// P4b: the assignments, dependencies and external-reference operations (API sections 3.6 and 5.1, API-130, API-151,
// API-164). Every write is a change set through the services; the handlers shape input and output only. MCP bindings
// arrive with P12 (`mcp: null`). Role, scope and group are recorded and unused in Releases 1-3 (REL-118): the
// `externalRefs.apply` operation records that a project reference needs `plan:write` and that a `status` token suffices
// for a task or milestone (API-164); R4-ACCOUNTS enforces it (the `insufficient_scope` leg of P04-AC-09 waits for it).
import { z } from 'zod';
import { AsgId, AssignmentView, DepId, DependencyView, DependencyStatus, DependencyType, ExternalRef, ExternalRefEntityType, ExternalRefMatch, PlanDate, assignmentCreateShape, assignmentPatchShape, dependencyCreateShape, dependencyPatchShape } from '@pp/schema';
import { defineOperation } from './types.ts';
import type { OpContext, OperationDef, OperationInput } from './types.ts';
import type { ListSpec } from '../http/list.ts';
import { validationError } from '../problem/problem.ts';
import type { ProjectContext } from '../services/projects/projects.ts';
import type { RefEntityType } from '../services/children/external-refs.ts';
import { Reason, base, ifMatch, problem, withoutReason, write, wireExample } from './reference.ts';

const ref = (ctx: OpContext): ProjectContext => ({
  access: ctx.access, actor: ctx.actor, channel: ctx.channel, requestId: ctx.requestId, today: ctx.today, audience: ctx.audience, ...(ctx.session ? { session: ctx.session } : {}),
});

const PROJECT_ID = 'prj_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const OTHER_PROJECT_ID = 'prj_01JD5K8Q2M7R4T9W3XAB6C0DEG';
const MILESTONE_ID = 'mil_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const TASK_ID = 'tsk_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const PERSON_ID = 'per_01JD5K8Q2M7R4T9W3XAB6C0DEG';
const ASSIGNMENT_ID = 'asg_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const DEPENDENCY_ID = 'dep_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const CHANGE_SET_ID = 'chg_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const projectRefPath = z.strictObject({ projectRef: z.string().min(1).max(128) });
const assignmentPath = z.strictObject({ assignmentId: AsgId });
const dependencyPath = z.strictObject({ dependencyId: DepId });
const Audience = z.enum(['internal', 'presentation']).optional();

const assignmentExample = {
  id: ASSIGNMENT_ID, ...wireExample, projectId: PROJECT_ID, personId: PERSON_ID, allocationPercent: 50, role: 'Lead engineer', sortOrder: 1,
};
const dependencyExample = {
  id: DEPENDENCY_ID, ...wireExample, projectId: PROJECT_ID, milestoneId: MILESTONE_ID, type: 'project', title: 'Platform release 12', target: { projectId: OTHER_PROJECT_ID, milestoneId: null }, eventId: null,
  ownerId: PERSON_ID, ownerText: null, needBy: '2027-02-19', window: null, whenNote: null, status: 'open', resolvedOn: null, sortOrder: 1,
};
const WARNING = (code: string, message: string, entity: string, id: string) => ({ code, severity: 'warning' as const, message, entity, entityId: id, projectId: PROJECT_ID });
const staleVersion = (path: string, what: string) => ({ name: 'stale version', status: 409, response: problem('version_conflict', 409, 'Version conflict', `The ${what} changed since you read it.`, path) });
const missingIfMatch = (path: string) => ({ name: 'if-match missing', status: 428, response: problem('precondition_required', 428, 'Precondition required', 'The If-Match header is required.', path) });
const invalid = (path: string, code: string, field: string) => ({ name: 'invalid', status: 422, response: problem('validation', 422, 'Validation failed', 'The request has 1 error.', path, [{ source: 'body', path: field, code, message: 'Invalid value.' }]) });
const rows = (data: unknown[]) => ({ data, page: { limit: 50, nextCursor: null, hasMore: false } });

// ---- assignments ------------------------------------------------------------------------------------------------

const assignmentFilters: ListSpec['filters'] = { personId: { type: 'string' }, hasAllocation: { type: 'boolean' } };
const assignmentsListSpec: ListSpec = { sortable: ['sortOrder'], defaultSort: 'sortOrder', filters: assignmentFilters };
const assignmentsQuerySpec: ListSpec = { ...assignmentsListSpec, filters: { ...assignmentFilters, projectId: { type: 'string' }, role: { type: 'string' } } };
const asgBase = (read: boolean, actions: ('create' | 'update' | 'delete')[] = []) => base({ area: 'assignments', read, entities: ['assignments'], actions });

const assignmentCreateBody = assignmentCreateShape.omit({ projectId: true }).extend({ reason: Reason });

export const assignmentsList: OperationDef = defineOperation({
  ...asgBase(true),
  name: 'assignments.list',
  summary: 'List the assignments of a project',
  description: 'In the project\'s own order (`sortOrder`). Filters `personId` and `hasAllocation=true|false` (an assignment with or without an allocation percentage).',
  input: { path: projectRefPath, query: z.strictObject({ audience: Audience }) },
  output: z.array(AssignmentView),
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'GET', path: '/projects/{projectRef}/assignments', successStatus: 200 },
  list: assignmentsListSpec,
  examples: [{ name: 'assignments', request: { path: { projectRef: 'alpha-upgrade' } }, response: rows([assignmentExample]) }],
  problemStatuses: [404],
  handler: async (ctx, input) => {
    const out = await ctx.services.assignments.list(ref(ctx), String(input.path.projectRef), { list: input.list as NonNullable<OperationInput['list']>, spec: assignmentsListSpec });
    return { data: out.rows, page: out.page, ...(out.meta ? { meta: out.meta } : {}) };
  },
});

export const assignmentsQuery: OperationDef = defineOperation({
  ...asgBase(true),
  name: 'assignments.query',
  summary: 'Query assignments across projects',
  description: 'The filters of `assignments.list` plus `projectId` and `role`. `?personId=...` is everything a person is assigned to.',
  input: { query: z.strictObject({ audience: Audience }) },
  output: z.array(AssignmentView),
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'GET', path: '/assignments', successStatus: 200 },
  list: assignmentsQuerySpec,
  examples: [{ name: 'a person', response: rows([assignmentExample]) }],
  handler: async (ctx, input) => {
    const out = await ctx.services.assignments.query(ref(ctx), { list: input.list as NonNullable<OperationInput['list']>, spec: assignmentsQuerySpec });
    return { data: out.rows, page: out.page, ...(out.meta ? { meta: out.meta } : {}) };
  },
});

export const assignmentsGet: OperationDef = defineOperation({
  ...asgBase(true),
  name: 'assignments.get',
  summary: 'Read one assignment',
  description: 'The assignment with its version.',
  input: { path: assignmentPath, query: z.strictObject({ audience: Audience }) },
  output: AssignmentView,
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'GET', path: '/assignments/{assignmentId}', successStatus: 200 },
  examples: [
    { name: 'assignment', request: { path: { assignmentId: ASSIGNMENT_ID } }, response: { data: assignmentExample } },
    { name: 'unknown', status: 404, response: problem('not_found', 404, 'Not found', 'No such resource.', `/api/v1/assignments/${ASSIGNMENT_ID}`) },
  ],
  problemStatuses: [404],
  handler: async (ctx, input) => {
    const out = await ctx.services.assignments.get(ref(ctx), String(input.path.assignmentId));
    return { data: out.view, etag: out.etag, ...(out.meta ? { meta: out.meta } : {}) };
  },
});

export const assignmentsCreate: OperationDef = defineOperation({
  ...asgBase(false, ['create']),
  name: 'assignments.create',
  summary: 'Assign a person to a project',
  description:
    '`personId` is required and must be a known person (`assignment.person_unknown`). `allocationPercent` is a number from 0 to 100 with at most 1 decimal (`assignment.allocation_invalid` otherwise; 0 is legal; a range such as `10-20` is not a number); null or absent is "No allocation set" and adds nothing to the rate. An assignment has no dates: the person counts for the whole project. A person has one assignment on a project (`assignment.person_duplicate`). A stakeholder may be assigned, with or without an allocation: the assignment is stored, counts for nothing (a stakeholder has no capacity) and raises no warning.',
  input: { path: projectRefPath, body: assignmentCreateBody },
  output: AssignmentView,
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'POST', path: '/projects/{projectRef}/assignments', successStatus: 201 },
  examples: [
    { name: 'create', request: { path: { projectRef: 'alpha-upgrade' }, body: { personId: PERSON_ID, allocationPercent: 50, role: 'Lead engineer' } }, response: { data: assignmentExample, warnings: [], changeSetId: CHANGE_SET_ID } },
    { name: 'allocation on a stakeholder', request: { path: { projectRef: 'alpha-upgrade' }, body: { personId: PERSON_ID, allocationPercent: 20 } }, response: { data: { ...assignmentExample, allocationPercent: 20, role: null }, warnings: [], changeSetId: CHANGE_SET_ID } },
    invalid('/api/v1/projects/alpha-upgrade/assignments', 'assignment.allocation_invalid', '/allocationPercent'),
  ],
  problemStatuses: [404, 422],
  handler: async (ctx, input) => {
    const { data, reason } = withoutReason(input.body);
    const w = await ctx.services.assignments.create(ref(ctx), String(input.path.projectRef), data, reason);
    return write(w, { location: `/api/v1/assignments/${String(w.view.id)}` });
  },
});

const upsertBody = assignmentCreateShape.omit({ projectId: true, sortOrder: true }).extend({ expectedVersion: z.int().min(1).optional(), reason: Reason });
export const assignmentsUpsert: OperationDef = defineOperation({
  ...asgBase(false, ['create', 'update']),
  name: 'assignments.upsert',
  summary: 'Create or update the assignment of a person',
  description:
    'Matches the existing assignment of that person on the project: updates it (`expectedVersion` checked when given), else creates one. The update is a patch (API-029, ruling Q20): a member absent from the body keeps its stored value, so an omitted `allocationPercent` keeps the stored allocation and an explicit `allocationPercent: null` clears it; on create an absent `allocationPercent` is null. 200 when updated, 201 when created. Without `expectedVersion` the version read inside the transaction is used. A person with two assignments on the project (possible in a plan from before OWN-D128) is refused (`assignment.person_duplicate`): change one by its id.',
  input: { path: projectRefPath, body: upsertBody },
  output: AssignmentView,
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'PUT', path: '/projects/{projectRef}/assignments', successStatus: 200 },
  examples: [
    { name: 'set', request: { path: { projectRef: 'alpha-upgrade' }, body: { personId: PERSON_ID, allocationPercent: 50 } }, response: { data: assignmentExample, warnings: [], changeSetId: CHANGE_SET_ID } },
    invalid('/api/v1/projects/alpha-upgrade/assignments', 'assignment.allocation_invalid', '/allocationPercent'),
    staleVersion('/api/v1/projects/alpha-upgrade/assignments', 'assignment'),
  ],
  problemStatuses: [404, 409, 422],
  handler: async (ctx, input) => {
    const { data, reason } = withoutReason(input.body);
    const { expectedVersion, ...rest } = data as { expectedVersion?: number } & Record<string, unknown>;
    const w = await ctx.services.assignments.upsert(ref(ctx), String(input.path.projectRef), rest, { expectedVersion, reason });
    return write(w, { status: w.created ? 201 : 200, ...(w.created ? { location: `/api/v1/assignments/${String(w.view.id)}` } : {}) });
  },
});

export const assignmentsUpdate: OperationDef = defineOperation({
  ...asgBase(false, ['update']),
  name: 'assignments.update',
  summary: 'Change an assignment',
  description: 'Patches the assignment; the rules of `assignments.create` apply to the result. `projectId` never changes (422 `immutable_field`). A token needs a `reason`.',
  input: { path: assignmentPath, body: assignmentPatchShape.extend({ reason: Reason }) },
  output: AssignmentView,
  concurrency: 'if_match',
  audience: 'redacts',
  rest: { method: 'PATCH', path: '/assignments/{assignmentId}', successStatus: 200 },
  examples: [
    { name: 'reallocate', request: { path: { assignmentId: ASSIGNMENT_ID }, body: { allocationPercent: 60, reason: 'Needed more time.' } }, response: { data: { ...assignmentExample, version: 2, allocationPercent: 60 }, warnings: [], changeSetId: CHANGE_SET_ID } },
    staleVersion(`/api/v1/assignments/${ASSIGNMENT_ID}`, 'assignment'),
    missingIfMatch(`/api/v1/assignments/${ASSIGNMENT_ID}`),
    invalid(`/api/v1/assignments/${ASSIGNMENT_ID}`, 'immutable_field', '/projectId'),
  ],
  problemStatuses: [404, 409, 422, 428],
  handler: async (ctx, input) => {
    const { data, reason } = withoutReason(input.body);
    return write(await ctx.services.assignments.update(ref(ctx), String(input.path.assignmentId), data, ifMatch(ctx), reason));
  },
});

export const assignmentsDelete: OperationDef = defineOperation({
  ...asgBase(false, ['delete']),
  name: 'assignments.delete',
  summary: 'Delete an assignment',
  description: 'A hard delete; the audit record keeps the prior document. A token needs a `reason` (query parameter).',
  input: { path: assignmentPath, query: z.strictObject({ reason: Reason }) },
  output: z.strictObject({ id: AsgId, deleted: z.literal(true) }),
  concurrency: 'if_match',
  rest: { method: 'DELETE', path: '/assignments/{assignmentId}', successStatus: 200 },
  examples: [
    { name: 'deleted', request: { path: { assignmentId: ASSIGNMENT_ID }, query: { reason: 'Left the project.' } }, response: { data: { id: ASSIGNMENT_ID, deleted: true }, warnings: [], changeSetId: CHANGE_SET_ID } },
    staleVersion(`/api/v1/assignments/${ASSIGNMENT_ID}`, 'assignment'),
  ],
  problemStatuses: [404, 409, 428],
  handler: async (ctx, input) => {
    const out = await ctx.services.assignments.delete(ref(ctx), String(input.path.assignmentId), ifMatch(ctx), input.query.reason as string | undefined);
    return { data: { id: out.view.id, deleted: true }, changeSetId: out.changeSetId, warnings: out.warnings };
  },
});

// ---- dependencies -----------------------------------------------------------------------------------------------

const dependencyFilters: ListSpec['filters'] = {
  type: { type: 'string', values: DependencyType.options },
  status: { type: 'string', values: DependencyStatus.options },
  milestoneId: { type: 'string' },
  ownerId: { type: 'string' },
  needBy: { type: 'plandate' },
};
const dependenciesListSpec: ListSpec = { sortable: ['sortOrder', 'needBy'], defaultSort: 'sortOrder', filters: dependencyFilters };
const dependenciesQuerySpec: ListSpec = { ...dependenciesListSpec, filters: { ...dependencyFilters, projectId: { type: 'string' }, targetProjectId: { type: 'string' }, eventId: { type: 'string' } } };
const depBase = (read: boolean, actions: ('create' | 'update' | 'delete')[] = []) => base({ area: 'dependencies', read, entities: ['dependencies'], actions });

export const dependenciesList: OperationDef = defineOperation({
  ...depBase(true),
  name: 'dependencies.list',
  summary: 'List the dependencies of a project',
  description: 'In the project\'s own order (`sortOrder`, default) or by `needBy` (undated last). Filters `type`, `status`, `milestoneId`, `ownerId` and `needBy` (with `.lte` and `.gte`).',
  input: { path: projectRefPath, query: z.strictObject({ audience: Audience }) },
  output: z.array(DependencyView),
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'GET', path: '/projects/{projectRef}/dependencies', successStatus: 200 },
  list: dependenciesListSpec,
  examples: [{ name: 'dependencies', request: { path: { projectRef: 'alpha-upgrade' } }, response: rows([dependencyExample]) }],
  problemStatuses: [404],
  handler: async (ctx, input) => {
    const out = await ctx.services.dependencies.list(ref(ctx), String(input.path.projectRef), { list: input.list as NonNullable<OperationInput['list']>, spec: dependenciesListSpec });
    return { data: out.rows, page: out.page, ...(out.meta ? { meta: out.meta } : {}) };
  },
});

export const dependenciesQuery: OperationDef = defineOperation({
  ...depBase(true),
  name: 'dependencies.query',
  summary: 'Query dependencies across projects',
  description: 'The filters of `dependencies.list` plus `projectId`, `targetProjectId` and `eventId`. `?targetProjectId=X` is what waits on project X. A restricted target the caller may not see is shown as `{ restricted: true }` and, on a project dependency, the title as "Restricted project" (API-070).',
  input: { query: z.strictObject({ audience: Audience }) },
  output: z.array(DependencyView),
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'GET', path: '/dependencies', successStatus: 200 },
  list: dependenciesQuerySpec,
  examples: [{ name: 'what waits on a project', response: rows([dependencyExample]) }],
  handler: async (ctx, input) => {
    const out = await ctx.services.dependencies.query(ref(ctx), { list: input.list as NonNullable<OperationInput['list']>, spec: dependenciesQuerySpec });
    return { data: out.rows, page: out.page, ...(out.meta ? { meta: out.meta } : {}) };
  },
});

export const dependenciesGet: OperationDef = defineOperation({
  ...depBase(true),
  name: 'dependencies.get',
  summary: 'Read one dependency',
  description: 'The dependency with its version.',
  input: { path: dependencyPath, query: z.strictObject({ audience: Audience }) },
  output: DependencyView,
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'GET', path: '/dependencies/{dependencyId}', successStatus: 200 },
  examples: [
    { name: 'dependency', request: { path: { dependencyId: DEPENDENCY_ID } }, response: { data: dependencyExample } },
    { name: 'unknown', status: 404, response: problem('not_found', 404, 'Not found', 'No such resource.', `/api/v1/dependencies/${DEPENDENCY_ID}`) },
  ],
  problemStatuses: [404],
  handler: async (ctx, input) => {
    const out = await ctx.services.dependencies.get(ref(ctx), String(input.path.dependencyId));
    return { data: out.view, etag: out.etag, ...(out.meta ? { meta: out.meta } : {}) };
  },
});

export const dependenciesCreate: OperationDef = defineOperation({
  ...depBase(false, ['create']),
  name: 'dependencies.create',
  summary: 'Add a dependency',
  description:
    '`type` and `title` are required (`dependency.title_required`). A `project` dependency names a `target` `{ projectId, milestoneId? }` (`dependency.target_not_found`, `dependency.target_self`, `dependency.target_type_mismatch` for a target on another type, `dependency.milestone_not_in_project`); a restricted target is accepted and warns `dependency.target_restricted`. `window` is `{ start, finish }` with start not after finish (`dependency.window_invalid`); dates are plan dates (`dependency.date_invalid`). An `eventId` is for an event dependency only; an owner is `ownerId` or `ownerText`, not both; `resolvedOn` needs the status `resolved` and is not after today (`value.not_allowed`). Warnings: `dependency.target_unresolved`, `dependency.target_not_in_plan`, `dependency.cycle`, `dependency.resolved_without_date`.',
  input: { path: projectRefPath, body: dependencyCreateShape.omit({ projectId: true }).extend({ reason: Reason }) },
  output: DependencyView,
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'POST', path: '/projects/{projectRef}/dependencies', successStatus: 201 },
  examples: [
    { name: 'create', request: { path: { projectRef: 'alpha-upgrade' }, body: { type: 'project', title: 'Platform release 12', target: { projectId: OTHER_PROJECT_ID }, needBy: '2027-02-19', ownerId: PERSON_ID, milestoneId: MILESTONE_ID } }, response: { data: dependencyExample, warnings: [], changeSetId: CHANGE_SET_ID } },
    { name: 'cycle', request: { path: { projectRef: 'alpha-upgrade' }, body: { type: 'project', title: 'Platform release 12', target: { projectId: OTHER_PROJECT_ID } } }, response: { data: dependencyExample, warnings: [WARNING('dependency.cycle', 'Project dependencies form a cycle.', 'dependencies', DEPENDENCY_ID)], changeSetId: CHANGE_SET_ID } },
    invalid('/api/v1/projects/alpha-upgrade/dependencies', 'dependency.target_self', '/operations/0/data/target'),
  ],
  problemStatuses: [404, 422],
  handler: async (ctx, input) => {
    const { data, reason } = withoutReason(input.body);
    const w = await ctx.services.dependencies.create(ref(ctx), String(input.path.projectRef), data, reason);
    return write(w, { location: `/api/v1/dependencies/${String(w.view.id)}` });
  },
});

export const dependenciesUpdate: OperationDef = defineOperation({
  ...depBase(false, ['update']),
  name: 'dependencies.update',
  summary: 'Change a dependency',
  description: 'Patches the dependency; the rules of `dependencies.create` apply to the result. `projectId` never changes (422 `immutable_field`). Setting `status` to `resolved` sets `resolvedOn` to the given day or today; leaving `resolved` clears it. A token needs a `reason`.',
  input: { path: dependencyPath, body: dependencyPatchShape.extend({ reason: Reason }) },
  output: DependencyView,
  concurrency: 'if_match',
  audience: 'redacts',
  rest: { method: 'PATCH', path: '/dependencies/{dependencyId}', successStatus: 200 },
  examples: [
    { name: 'redate', request: { path: { dependencyId: DEPENDENCY_ID }, body: { needBy: '2027-03-05', reason: 'The vendor slipped.' } }, response: { data: { ...dependencyExample, version: 2, needBy: '2027-03-05' }, warnings: [], changeSetId: CHANGE_SET_ID } },
    staleVersion(`/api/v1/dependencies/${DEPENDENCY_ID}`, 'dependency'),
    missingIfMatch(`/api/v1/dependencies/${DEPENDENCY_ID}`),
    invalid(`/api/v1/dependencies/${DEPENDENCY_ID}`, 'immutable_field', '/projectId'),
  ],
  problemStatuses: [404, 409, 422, 428],
  handler: async (ctx, input) => {
    const { data, reason } = withoutReason(input.body);
    return write(await ctx.services.dependencies.update(ref(ctx), String(input.path.dependencyId), data, ifMatch(ctx), reason));
  },
});

export const dependenciesResolve: OperationDef = defineOperation({
  ...depBase(false, ['update']),
  name: 'dependencies.resolve',
  summary: 'Resolve a dependency',
  description: 'Sets `status` to `resolved` and `resolvedOn` to the given day or today; a day after today is 422 `value.not_allowed`. Resolving a dependency that is already resolved on that day is a no-op (`changeSetId` null). A token needs a `reason`.',
  input: { path: dependencyPath, body: z.strictObject({ resolvedOn: PlanDate.optional(), reason: Reason }) },
  output: DependencyView,
  concurrency: 'if_match',
  audience: 'redacts',
  rest: { method: 'POST', path: '/dependencies/{dependencyId}/resolve', successStatus: 200 },
  examples: [
    { name: 'resolve', request: { path: { dependencyId: DEPENDENCY_ID }, body: { resolvedOn: '2026-12-03' } }, response: { data: { ...dependencyExample, version: 2, status: 'resolved', resolvedOn: '2026-12-03' }, warnings: [], changeSetId: CHANGE_SET_ID } },
    staleVersion(`/api/v1/dependencies/${DEPENDENCY_ID}/resolve`, 'dependency'),
    missingIfMatch(`/api/v1/dependencies/${DEPENDENCY_ID}/resolve`),
  ],
  problemStatuses: [404, 409, 422, 428],
  handler: async (ctx, input) => {
    const body = input.body as { resolvedOn?: string; reason?: string };
    return write(await ctx.services.dependencies.resolve(ref(ctx), String(input.path.dependencyId), body, ifMatch(ctx)));
  },
});

export const dependenciesDelete: OperationDef = defineOperation({
  ...depBase(false, ['delete']),
  name: 'dependencies.delete',
  summary: 'Delete a dependency',
  description: 'A hard delete; the audit record keeps the prior document. A token needs a `reason` (query parameter).',
  input: { path: dependencyPath, query: z.strictObject({ reason: Reason }) },
  output: z.strictObject({ id: DepId, deleted: z.literal(true) }),
  concurrency: 'if_match',
  rest: { method: 'DELETE', path: '/dependencies/{dependencyId}', successStatus: 200 },
  examples: [
    { name: 'deleted', request: { path: { dependencyId: DEPENDENCY_ID }, query: { reason: 'No longer needed.' } }, response: { data: { id: DEPENDENCY_ID, deleted: true }, warnings: [], changeSetId: CHANGE_SET_ID } },
    staleVersion(`/api/v1/dependencies/${DEPENDENCY_ID}`, 'dependency'),
  ],
  problemStatuses: [404, 409, 428],
  handler: async (ctx, input) => {
    const out = await ctx.services.dependencies.delete(ref(ctx), String(input.path.dependencyId), ifMatch(ctx), input.query.reason as string | undefined);
    return { data: { id: out.view.id, deleted: true }, changeSetId: out.changeSetId, warnings: out.warnings };
  },
});

// ---- external references ----------------------------------------------------------------------------------------

const applyBody = z.strictObject({
  entityType: ExternalRefEntityType,
  id: z.string().min(1).max(40),
  action: z.enum(['set', 'remove']),
  system: ExternalRef.shape.system,
  key: ExternalRef.shape.key,
  url: ExternalRef.shape.url.optional(),
  note: ExternalRef.shape.note.optional(),
  expectedVersion: z.int().min(1).optional(),
});
const applyOut = z.strictObject({ entityType: ExternalRefEntityType, id: z.string(), version: z.int().min(1), label: z.string(), externalRefs: z.array(ExternalRef) });
const refExample = { system: 'jira', key: 'KEY-1001', url: 'https://jira.example.test/browse/KEY-1001', note: null };

export const externalRefsApply: OperationDef = defineOperation({
  ...base({ area: 'externalRefs', read: false, group: 'G06', role: 'contributor', scopes: ['status', 'plan:write'], entities: ['projects', 'milestones', 'tasks'], actions: ['update'] }),
  name: 'externalRefs.apply',
  summary: 'Set or remove one external reference',
  description:
    '`set` updates `url` and `note` of the entry with the same `(system, key)` (case-insensitive) or appends one; `remove` deletes it and is idempotent when absent. A request that changes nothing is a no-op: no version bump, `changeSetId` null. `expectedVersion` is the entity\'s version when given. It warns `external_ref_elsewhere` when the pair is held by another record the caller may see (the warning never names it). The `status` scope suffices for tasks and milestones; a project needs `plan:write` (API-164, recorded; enforced from R4-ACCOUNTS). Never a plan write for a task or milestone (ruling V10), so no `reason` is needed.',
  input: { body: applyBody },
  output: applyOut,
  concurrency: 'none',
  audience: 'n/a',
  planWrite: false,
  rest: { method: 'POST', path: '/external-refs', successStatus: 200 },
  examples: [
    { name: 'set on a task', request: { body: { entityType: 'tasks', id: TASK_ID, action: 'set', system: 'jira', key: 'KEY-1001', url: refExample.url } }, response: { data: { entityType: 'tasks', id: TASK_ID, version: 2, label: 'Upgrade QA', externalRefs: [refExample] }, warnings: [], changeSetId: CHANGE_SET_ID } },
    { name: 'held elsewhere', request: { body: { entityType: 'tasks', id: TASK_ID, action: 'set', system: 'jira', key: 'KEY-1001' } }, response: { data: { entityType: 'tasks', id: TASK_ID, version: 2, label: 'Upgrade QA', externalRefs: [refExample] }, warnings: [{ code: 'external_ref_elsewhere', severity: 'warning', message: 'The same reference is held by another record.', path: '/key' }], changeSetId: CHANGE_SET_ID } },
    { name: 'unknown', status: 404, request: { body: { entityType: 'tasks', id: TASK_ID, action: 'remove', system: 'jira', key: 'KEY-1001' } }, response: problem('not_found', 404, 'Not found', 'No such resource.', '/api/v1/external-refs') },
  ],
  authz: { ...base({ area: 'externalRefs', read: false, group: 'G06', role: 'contributor', scopes: ['status', 'plan:write'], entities: [] }).authz, ownership: 'task_project_member' },
  problemStatuses: [403, 404, 409, 422],
  handler: async (ctx, input) => {
    const out = await ctx.services.externalRefs.apply(ref(ctx), input.body as never);
    return { data: out.view, changeSetId: out.changeSetId, warnings: out.warnings };
  },
});

const TYPE_NAMES: Record<string, RefEntityType> = { project: 'projects', milestone: 'milestones', task: 'tasks' };
const lookupSpec: ListSpec = {
  sortable: ['id'],
  defaultSort: 'id',
  filters: { system: { type: 'string' }, key: { type: 'string' }, types: { type: 'string', values: ['project', 'milestone', 'task'] }, includeDeleted: { type: 'boolean' } },
};

export const lookupExternalRef: OperationDef = defineOperation({
  ...base({ area: 'lookup', read: true, entities: [] }),
  name: 'lookup.externalRef',
  summary: 'Find the records holding an external reference',
  description:
    '`system` is required (case-insensitive); `key` is compared exactly and case-insensitively (no wildcards) and, when omitted, lists every record with a reference of that system. `types` narrows to `project`, `milestone` and `task`. Each match carries the `version`, so the caller can write at once with the right `If-Match`. A deleted record and the records of a deleted project match only with `includeDeleted=true`; a record the caller may not see never matches (API-151). No match is 200 with an empty list.',
  input: { query: z.strictObject({}) },
  output: z.array(ExternalRefMatch),
  concurrency: 'none',
  rest: { method: 'GET', path: '/lookup/external-ref', successStatus: 200 },
  list: lookupSpec,
  examples: [
    { name: 'a key', response: rows([{ entityType: 'tasks', id: TASK_ID, version: 2, projectId: PROJECT_ID, projectKey: 'alpha-upgrade', title: 'Upgrade QA', status: 'not-started', refs: [refExample], ref: refExample }]) },
    { name: 'no match', response: rows([]) },
  ],
  handler: async (ctx, input) => {
    const list = input.list as NonNullable<OperationInput['list']>;
    const value = (field: string) => list.filters.find((filter) => filter.field === field)?.values ?? null;
    const system = value('system');
    if (!system || system.length !== 1 || String(system[0]).trim() === '') throw validationError([{ source: 'query', path: 'system', code: 'filter_requires', message: 'system is required.' }]);
    const key = value('key');
    const types = value('types');
    const out = await ctx.services.externalRefs.lookup(ref(ctx), {
      system: String(system[0]),
      ...(key && key.length > 0 ? { key: String(key[0]) } : {}),
      ...(types ? { types: types.map((type) => TYPE_NAMES[String(type)] as RefEntityType) } : {}),
      includeDeleted: value('includeDeleted')?.[0] === true,
      list,
    });
    return { data: out.rows, page: out.page };
  },
});

export const LINK_OPERATIONS: readonly OperationDef[] = [
  assignmentsList, assignmentsQuery, assignmentsGet, assignmentsCreate, assignmentsUpsert, assignmentsUpdate, assignmentsDelete,
  dependenciesList, dependenciesQuery, dependenciesGet, dependenciesCreate, dependenciesUpdate, dependenciesResolve, dependenciesDelete,
  externalRefsApply, lookupExternalRef,
];
