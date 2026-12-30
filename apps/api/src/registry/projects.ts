// P3: the projects and attachments operations (API section 3.4, 3.9) and the public `changes.preview|apply` (3.5, API-183).
// Every write is a change set through the services; the handlers shape input and output only. MCP bindings arrive with P12
// (`mcp: null`). Role, scope and group are recorded and unused (REL-118).
import { z } from 'zod';
import { AttId, AttachmentKind, AttachmentView, Health, Lifecycle, PlanDate, PrjId, ProjectType, TaskStatus, ProjectView, ATTACHMENT_DEFAULTS, projectCreateShape, projectPatchShape, makeChangeSetRequestSchema } from '@pp/schema';
import { ChangePreviewImpact } from '@pp/schema/plan';
import { defineOperation } from './types.ts';
import type { OpContext, OperationDef, OperationInput } from './types.ts';
import type { ListSpec } from '../http/list.ts';
import { validationError } from '../problem/problem.ts';
import type { ProjectContext } from '../services/projects/projects.ts';
import { PRODUCTION_ENTITIES } from '../entities/index.ts';
import { Bool, NOW, Reason, base, deleted, ifMatch, problem, withoutReason, write, wireExample } from './reference.ts';

const ref = (ctx: OpContext): ProjectContext => ({
  access: ctx.access, actor: ctx.actor, channel: ctx.channel, requestId: ctx.requestId, today: ctx.today, asOf: ctx.asOf ?? null, audience: ctx.audience, ...(ctx.session ? { session: ctx.session } : {}),
});

const PROJECT_ID = 'prj_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const ATTACHMENT_ID = 'att_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const CHANGE_SET_ID = 'chg_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const projectRefPath = z.strictObject({ projectRef: z.string().min(1).max(128) });
const Audience = z.enum(['internal', 'presentation']).optional();
const Expand = z.string().optional();
/** OWN-D148: which projects a read holds; absent is `exclude`. */
const Archived = z.enum(['exclude', 'include', 'only']).optional();

const projectExample = {
  id: PROJECT_ID, ...wireExample, key: 'alpha-upgrade', previousKeys: [], title: 'Alpha Upgrade', planTitle: null, summary: 'Upgrade the Alpha platform.', tags: ['platform'],
  lifecycle: 'active', health: 'on-track', healthNote: null, rank: 1, goalIds: [], groupId: null, type: 'work', startDate: '2027-01-04', finishDate: null, sizeDays: 30, remainingDays: null, remainingAsOf: null,
  brief: 'The Alpha platform upgrade.', epic: null, visibility: 'normal', nextMilestoneNumber: 1, closure: null, legacy: null, archived: false, deletedAt: null,
};
const attachmentExample = { id: ATTACHMENT_ID, ...wireExample, projectId: PROJECT_ID, title: 'Charter', url: 'https://example.test/charter', kind: 'link', note: null };
const missingIfMatch = (path: string) => ({ name: 'if-match missing', status: 428, response: problem('precondition_required', 428, 'Precondition required', 'The If-Match header is required.', path) });
const staleVersion = (path: string) => ({ name: 'stale version', status: 409, response: problem('version_conflict', 409, 'Version conflict', 'The project changed since you read it.', path) });
const invalid = (path: string, code: string, field: string) => ({ name: 'invalid', status: 422, response: problem('validation', 422, 'Validation failed', 'The request has 1 error.', path, [{ source: 'body', path: field, code, message: 'Invalid value.' }]) });

// ---- list and get -----------------------------------------------------------------------------------------------

const projectsList: ListSpec = {
  sortable: ['planOrder', 'rank', 'key', 'title', 'startDate', 'updatedAt'],
  defaultSort: 'startDate,key',
  filters: {
    lifecycle: { type: 'string', values: Lifecycle.options },
    health: { type: 'string', values: Health.options },
    type: { type: 'string', values: ProjectType.options }, // OWN-D47: was `kind`
    goalId: { type: 'string' },
    groupId: { type: 'string' },
    personId: { type: 'string' },
    tag: { type: 'string' },
    inPlan: { type: 'boolean' },
    rank: { type: 'number' },
    visibility: { type: 'string', values: ['normal', 'restricted'] },
    externalRef: { type: 'string' },
    externalSystem: { type: 'string' },
    hasExternalRef: { type: 'boolean' },
  },
  textFields: ['title', 'key', 'summary', 'tags'],
  expandable: ['milestones', 'tasks', 'assignments', 'dependencies', 'waits', 'attachments', 'goals', 'group', 'people', 'counts', 'calc'],
  mdFields: ['summary'],
};

export const projectsListOp: OperationDef = defineOperation({
  ...base({ area: 'projects', read: true, entities: [] }),
  name: 'projects.list',
  summary: 'List projects',
  description:
    'Sorted by `startDate,key` by default (OWN-D24: the entered start date, no start date last, then the key; a list shows no group headings), or by `planOrder` (the grouped plan order of BR-ORDER: groups by earliest start date, No group last, a group\'s members by start date, no start date last, then the key; OWN-D93: `rank` orders nothing here), `rank` (a plain field), `key`, `title`, `startDate` or `updatedAt`. With neither `inPlan` nor `lifecycle` the list holds the proposed, active and paused projects; closed ones need `inPlan=false` or an explicit `lifecycle`. `inPlan=true` means a plan lifecycle (proposed, active or paused) and not deleted; a rank is not required (OWN-D22). `q` searches title, key, summary and tags. `expand` accepts `milestones`, `tasks`, `assignments`, `dependencies`, `waits`, `attachments`, `goals`, `group`, `people` and `counts` (children in their default order; `people` adds `meta.people`; `calc` adds `calc.schedule`, the calculated `ProjectSchedule` or null, with `meta.today` and `meta.asOf`; `asOf` applies with `calc`). Under `audience=presentation`, and always for a viewer, internal fields are removed. An archived project (OWN-D148) is left out; `archived=include` adds the archived ones and `archived=only` holds nothing else (Settings, Projects is the one screen that asks).',
  input: { query: z.strictObject({ includeDeleted: Bool.optional(), archived: Archived, audience: Audience, asOf: PlanDate.optional() }) },
  output: z.array(ProjectView),
  concurrency: 'none',
  audience: 'redacts',
  asOf: true,
  rest: { method: 'GET', path: '/projects', successStatus: 200 },
  list: projectsList,
  examples: [{ name: 'projects', response: { data: [projectExample], page: { limit: 50, nextCursor: null, hasMore: false } } }],
  handler: async (ctx, input) => {
    const out = await ctx.services.projects.list(ref(ctx), { list: input.list as NonNullable<OperationInput['list']>, spec: projectsList, includeDeleted: input.query.includeDeleted === 'true', archived: input.query.archived as 'exclude' | 'include' | 'only' | undefined });
    return { data: out.rows, page: out.page, ...(out.meta ? { meta: out.meta } : {}) };
  },
});

export const projectsGet: OperationDef = defineOperation({
  ...base({ area: 'projects', read: true, entities: [] }),
  name: 'projects.get',
  summary: 'Read one project',
  description:
    'By id, key or a retired key. A retired key (`previousKeys`) answers 308 with the canonical path in `Location`; clients follow it. `expand` accepts `milestones`, `tasks`, `assignments`, `dependencies`, `waits`, `attachments`, `goals`, `group`, `people` and `counts`: children embed in their default order (milestones by date then number, waits by start date, the others by `sortOrder`; each wait carries its calculated `firstDay` and `endDate`), `counts` adds the counts of milestones (kind milestone), tasks, assignments, waits and open dependencies, `people` adds `meta.people`; `taskStatus` (comma list) filters the expanded tasks. A deleted project is 404 unless `includeDeleted=true`. An archived project (OWN-D148) is 404, as a project that does not exist, unless `archived=include`.',
  input: { path: projectRefPath, query: z.strictObject({ expand: Expand, taskStatus: z.string().optional(), includeDeleted: Bool.optional(), archived: z.enum(['exclude', 'include']).optional(), audience: Audience, asOf: PlanDate.optional() }) },
  output: ProjectView,
  concurrency: 'none',
  audience: 'redacts',
  asOf: true,
  rest: { method: 'GET', path: '/projects/{projectRef}', successStatus: 200 },
  examples: [
    { name: 'project', request: { path: { projectRef: 'alpha-upgrade' } }, response: { data: projectExample } },
    { name: 'unknown', status: 404, response: problem('not_found', 404, 'Not found', 'No such resource.', '/api/v1/projects/nope') },
  ],
  problemStatuses: [308, 404],
  handler: async (ctx, input) => {
    const expand = typeof input.query.expand === 'string' ? input.query.expand.split(',').map((part) => part.trim()).filter(Boolean) : [];
    const unknown = expand.filter((name) => !(projectsList.expandable as readonly string[]).includes(name));
    if (unknown.length > 0) {
      throw validationError(unknown.map((name) => ({ source: 'query' as const, path: 'expand', code: 'invalid_value', message: `Cannot expand ${name}.` })));
    }
    const statuses = typeof input.query.taskStatus === 'string' ? input.query.taskStatus.split(',').map((part) => part.trim()).filter(Boolean) : undefined;
    const badStatus = (statuses ?? []).filter((value) => !(TaskStatus.options as readonly string[]).includes(value));
    if (badStatus.length > 0) throw validationError([{ source: 'query' as const, path: 'taskStatus', code: 'invalid_value', message: 'Unknown task status.' }]);
    const out = await ctx.services.projects.get(ref(ctx), String(input.path.projectRef), { expand, includeDeleted: input.query.includeDeleted === 'true', includeArchived: input.query.archived === 'include', taskStatus: statuses });
    if (out.redirectTo) return { data: null, status: 308, location: out.redirectTo };
    return { data: out.view, etag: out.etag, ...(out.meta ? { meta: out.meta } : {}) };
  },
});

// ---- create, update, delete, restore, rename --------------------------------------------------------------------

const createBody = projectCreateShape.extend({ reason: Reason });
const patchBody = projectPatchShape.extend({ reason: Reason });

export const projectsCreate: OperationDef = defineOperation({
  ...base({ area: 'projects', read: false, entities: ['projects'], actions: ['create'] }),
  name: 'projects.create',
  summary: 'Create a project',
  description:
    '`key` and `title` are required; `type` defaults to `work`, `lifecycle` to `proposed`, `health` to `on-track`. An optional `rank` (a whole number from 1) is the position of the project inside its group; it is not unique and nothing else shifts. `visibility` and `restrictedTo` are refused from a token (403 `session_required`). A key held by a hidden or deleted project answers a generic 409 `duplicate`.',
  input: { body: createBody },
  output: ProjectView,
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'POST', path: '/projects', successStatus: 201 },
  examples: [
    { name: 'create', request: { body: { key: 'alpha-upgrade', title: 'Alpha Upgrade' } }, response: { data: projectExample, warnings: [{ code: 'project.no_start', severity: 'warning', message: 'The project has no start date, so it cannot be scheduled.', entity: 'projects', entityId: PROJECT_ID, projectId: PROJECT_ID }], changeSetId: CHANGE_SET_ID } },
    { name: 'duplicate key', status: 409, response: problem('duplicate', 409, 'Duplicate', 'This key is already used.', '/api/v1/projects', [{ source: 'body', path: '/key', code: 'project.key_duplicate', message: 'This key is already used.' }]) },
    invalid('/api/v1/projects', 'project.key_invalid', '/key'),
  ],
  problemStatuses: [403, 409, 422],
  handler: async (ctx, input) => {
    const { data, reason } = withoutReason(input.body);
    const w = await ctx.services.projects.create(ref(ctx), data, reason);
    return write(w, { location: `/api/v1/projects/${String(w.view.id)}` });
  },
});

export const projectsUpdate: OperationDef = defineOperation({
  ...base({ area: 'projects', read: false, entities: ['projects'], actions: ['update'] }),
  name: 'projects.update',
  summary: 'Change a project',
  description:
    'Patches the project; the server-set keys are refused (422 `unrecognized_keys`). `key` renames it (the old key redirects). `lifecycle` follows the table of the lifecycle actions; a close needs `closure.date`. On a closed project `closure.date` and `closure.outcome` may be edited. Writing `remainingDays` sets `remainingAsOf` to today. Moving the `startDate` of a work project from one day to another moves its milestones that are not done and its waits by the same number of working days, in the same change set (listed in `meta.sideEffects`; deadlines, done milestones and items the same change set names stay; OWN-D62); moving an event moves its finish and its milestones that are not done by the same working days (weekends and holidays skipped, as the items of a work project move; OWN-D150). `carry: false` saves the new `startDate` alone and moves none of these (default true; it is a choice of the write and is not stored; OWN-D76). `visibility` and `restrictedTo` are refused from a token. `archived` (OWN-D148) is sent alone, with no other field (422 `project.archive_alone`): `true` archives the project, `false` brings it back, exactly as `projects.archive` and `projects.unarchive` do, and only the owner may send it (403). Every other change of an archived project is refused: 422 `project.archived`.',
  input: { path: projectRefPath, body: patchBody },
  output: ProjectView,
  concurrency: 'if_match',
  audience: 'redacts',
  rest: { method: 'PATCH', path: '/projects/{projectRef}', successStatus: 200 },
  examples: [
    { name: 'retitle', request: { path: { projectRef: 'alpha-upgrade' }, body: { title: 'Alpha Upgrade 2' } }, response: { data: { ...projectExample, version: 2, title: 'Alpha Upgrade 2' }, warnings: [], changeSetId: CHANGE_SET_ID } },
    { name: 'start date alone', request: { path: { projectRef: 'alpha-upgrade' }, body: { startDate: '2027-02-15', carry: false } }, response: { data: { ...projectExample, version: 2, startDate: '2027-02-15' }, warnings: [], changeSetId: CHANGE_SET_ID } },
    staleVersion('/api/v1/projects/alpha-upgrade'),
    missingIfMatch('/api/v1/projects/alpha-upgrade'),
    invalid('/api/v1/projects/alpha-upgrade', 'unrecognized_keys', '/nextMilestoneNumber'),
  ],
  problemStatuses: [403, 404, 409, 422, 428],
  handler: async (ctx, input) => {
    const { data, reason } = withoutReason(input.body);
    return write(await ctx.services.projects.update(ref(ctx), String(input.path.projectRef), data, ifMatch(ctx), reason));
  },
});

export const projectsDelete: OperationDef = defineOperation({
  ...base({ area: 'projects', read: false, group: 'G10', role: 'owner', scopes: ['admin'], entities: ['projects'], actions: ['delete'] }),
  name: 'projects.delete',
  summary: 'Delete a project',
  description:
    'A soft delete (`deletedAt`): the rank is kept as it is and the children become read-only. A token needs a `reason` (query parameter), also in simple access mode (owner ruling Z13). Restore with `projects.restore`.',
  input: { path: projectRefPath, query: z.strictObject({ reason: Reason }) },
  output: z.strictObject({ id: PrjId, deleted: z.literal(true) }),
  concurrency: 'if_match',
  rest: { method: 'DELETE', path: '/projects/{projectRef}', successStatus: 200 },
  examples: [
    { name: 'deleted', request: { path: { projectRef: 'alpha-upgrade' }, query: { reason: 'Created in error.' } }, response: { data: { id: PROJECT_ID, deleted: true }, warnings: [], changeSetId: CHANGE_SET_ID } },
    staleVersion('/api/v1/projects/alpha-upgrade'),
  ],
  problemStatuses: [404, 409, 422, 428],
  handler: async (ctx, input) => {
    const w = await ctx.services.projects.delete(ref(ctx), String(input.path.projectRef), ifMatch(ctx), input.query.reason as string | undefined);
    return deleted(w.view.id, w);
  },
});

export const projectsRestore: OperationDef = defineOperation({
  ...base({ area: 'projects', read: false, group: 'G10', role: 'owner', scopes: ['admin'], entities: ['projects'], actions: ['restore'] }),
  name: 'projects.restore',
  summary: 'Restore a deleted project',
  description:
    'Clears `deletedAt`; no If-Match. The stored `rank` is kept; a `rank` in the body replaces it. A token needs a `reason`.',
  input: { path: projectRefPath, body: z.strictObject({ rank: z.int().min(1).optional(), reason: Reason }) },
  output: ProjectView,
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'POST', path: '/projects/{projectRef}/restore', successStatus: 200 },
  examples: [
    { name: 'restored', request: { path: { projectRef: PROJECT_ID }, body: { reason: 'Deleted by mistake.' } }, response: { data: projectExample, warnings: [], changeSetId: CHANGE_SET_ID } },
    { name: 'not deleted', status: 404, response: problem('not_found', 404, 'Not found', 'No such resource.', `/api/v1/projects/${PROJECT_ID}/restore`) },
  ],
  problemStatuses: [404, 409, 422],
  handler: async (ctx, input) => write(await ctx.services.projects.restore(ref(ctx), String(input.path.projectRef), input.body.rank as number | undefined, input.body.reason as string | undefined)),
});

// ---- archive and unarchive (OWN-D148) ---------------------------------------------------------------------------

const archivedProblem = (path: string) => ({ name: 'archived', status: 422, response: problem('validation', 422, 'Validation failed', 'This project is archived. An owner can unarchive it in Settings.', path, [{ source: 'body', path: '', code: 'project.archived', message: 'This project is archived. An owner can unarchive it in Settings.' }]) });

export const projectsArchive: OperationDef = defineOperation({
  ...base({ area: 'projects', read: false, group: 'G10', role: 'owner', scopes: ['admin'], entities: ['projects'], actions: ['update'] }),
  name: 'projects.archive',
  summary: 'Archive a project',
  description:
    'OWN-D148: sets `archived` to true, whatever the lifecycle. The project leaves the plan and every read but `projects.list` with `archived=include|only` and `projects.get` with `archived=include`: it is not scheduled, its work counts in nobody\'s load, and a dependency of another project that waits on it stays open and names a project the plan no longer has (warning `project.has_dependents`). Nothing is deleted and nothing else in the project changes. While it is archived, every write to it and to what it holds is refused (422 `project.archived`), except `projects.unarchive` and `projects.delete`. One audited change set, undoable. The owner only (403 otherwise). A token needs a `reason`.',
  input: { path: projectRefPath, body: z.strictObject({ reason: Reason }) },
  output: ProjectView,
  concurrency: 'if_match',
  audience: 'redacts',
  since: '1.58',
  rest: { method: 'POST', path: '/projects/{projectRef}/archive', successStatus: 200 },
  examples: [
    { name: 'archived', request: { path: { projectRef: 'alpha-upgrade' }, body: {} }, response: { data: { ...projectExample, version: 2, archived: true }, warnings: [], changeSetId: CHANGE_SET_ID } },
    staleVersion('/api/v1/projects/alpha-upgrade/archive'),
  ],
  problemStatuses: [403, 404, 409, 422, 428],
  handler: async (ctx, input) => write(await ctx.services.projects.archive(ref(ctx), String(input.path.projectRef), ifMatch(ctx), input.body.reason as string | undefined)),
});

export const projectsUnarchive: OperationDef = defineOperation({
  ...base({ area: 'projects', read: false, group: 'G10', role: 'owner', scopes: ['admin'], entities: ['projects'], actions: ['update'] }),
  name: 'projects.unarchive',
  summary: 'Unarchive a project',
  description:
    'OWN-D148: sets `archived` to false. The project is back in the plan and in every read as it was, with everything it holds. Refused with 422 `project.plan_name_duplicate` when another plan project took its plan name meanwhile. One audited change set, undoable. The owner only (403 otherwise). A token needs a `reason`.',
  input: { path: projectRefPath, body: z.strictObject({ reason: Reason }) },
  output: ProjectView,
  concurrency: 'if_match',
  audience: 'redacts',
  since: '1.58',
  rest: { method: 'POST', path: '/projects/{projectRef}/unarchive', successStatus: 200 },
  examples: [
    { name: 'unarchived', request: { path: { projectRef: 'alpha-upgrade' }, body: {} }, response: { data: { ...projectExample, version: 3 }, warnings: [], changeSetId: CHANGE_SET_ID } },
    archivedProblem('/api/v1/projects/alpha-upgrade'),
  ],
  problemStatuses: [403, 404, 409, 422, 428],
  handler: async (ctx, input) => write(await ctx.services.projects.unarchive(ref(ctx), String(input.path.projectRef), ifMatch(ctx), input.body.reason as string | undefined)),
});

export const projectsRenameKey: OperationDef = defineOperation({
  ...base({ area: 'projects', read: false, entities: ['projects'], actions: ['update'] }),
  name: 'projects.renameKey',
  summary: 'Rename a project key',
  description: 'The old key goes to `previousKeys` and redirects (308) permanently. A key held by another project is 409 `duplicate`.',
  input: { path: projectRefPath, body: z.strictObject({ key: projectCreateShape.shape.key, reason: Reason }) },
  output: ProjectView,
  concurrency: 'if_match',
  audience: 'redacts',
  rest: { method: 'POST', path: '/projects/{projectRef}/rename-key', successStatus: 200 },
  examples: [
    { name: 'renamed', request: { path: { projectRef: 'alpha-upgrade' }, body: { key: 'alpha-platform' } }, response: { data: { ...projectExample, version: 2, key: 'alpha-platform', previousKeys: [{ key: 'alpha-upgrade', until: '2026-12-04' }] }, warnings: [], changeSetId: CHANGE_SET_ID } },
    { name: 'duplicate key', status: 409, response: problem('duplicate', 409, 'Duplicate', 'This key is already used.', '/api/v1/projects/alpha-upgrade/rename-key', [{ source: 'body', path: '/key', code: 'project.key_duplicate', message: 'This key is already used.' }]) },
  ],
  problemStatuses: [404, 409, 422, 428],
  handler: async (ctx, input) => write(await ctx.services.projects.renameKey(ref(ctx), String(input.path.projectRef), String(input.body.key), ifMatch(ctx), input.body.reason as string | undefined)),
});

// ---- lifecycle actions ------------------------------------------------------------------------------------------

type Action = 'activate' | 'pause' | 'resume' | 'complete' | 'defer' | 'cancel' | 'reopen';
const closureBody = { date: PlanDate.optional(), outcome: z.string().max(10_000).optional(), reason: Reason };
const ACTIONS: Record<Action, { summary: string; description: string; body: z.ZodRawShape; example: Record<string, unknown>; to: string }> = {
  activate: { summary: 'Activate a project', description: '`proposed` to `active`.', body: { reason: Reason }, example: {}, to: 'active' },
  pause: { summary: 'Pause a project', description: '`active` to `paused`; an optional `healthNote` is stored.', body: { healthNote: z.string().max(200).optional(), reason: Reason }, example: { healthNote: 'Waiting for the vendor.' }, to: 'paused' },
  resume: { summary: 'Resume a project', description: '`paused` to `active`.', body: { reason: Reason }, example: {}, to: 'active' },
  complete: { summary: 'Complete a project', description: '`active` or `paused` to `complete`. `date` defaults to today. The project leaves the plan; its rank stays as it is.', body: closureBody, example: { outcome: 'Delivered.' }, to: 'complete' },
  defer: { summary: 'Defer a project', description: 'From `proposed`, `active` or `paused` to `deferred`. `date` defaults to today.', body: closureBody, example: { outcome: 'Postponed to next year.' }, to: 'deferred' },
  cancel: { summary: 'Cancel a project', description: 'From `proposed`, `active`, `paused` or `deferred` to `cancelled`. `date` defaults to today.', body: closureBody, example: { outcome: 'No longer needed.' }, to: 'cancelled' },
  reopen: {
    summary: 'Reopen a closed project',
    description: 'From `complete`, `deferred` or `cancelled`; `closure` becomes null. `lifecycle` defaults to `active`. A `rank` that is given replaces the stored one; absent keeps it.',
    body: { lifecycle: z.enum(['proposed', 'active', 'paused']).optional(), rank: z.int().min(1).nullable().optional(), reason: Reason },
    example: {},
    to: 'active',
  },
};

const actionOp = (name: Action): OperationDef => {
  const spec = ACTIONS[name];
  const path = `/api/v1/projects/alpha-upgrade/${name}`;
  return defineOperation({
    ...base({ area: 'projects', read: false, entities: ['projects'], actions: ['update'] }),
    name: `projects.${name}`,
    summary: spec.summary,
    description: spec.description,
    input: { path: projectRefPath, body: z.strictObject(spec.body) },
    output: ProjectView,
    concurrency: 'if_match',
    audience: 'redacts',
    rest: { method: 'POST', path: `/projects/{projectRef}/${name}`, successStatus: 200 },
    examples: [
      { name, request: { path: { projectRef: 'alpha-upgrade' }, body: spec.example }, response: { data: { ...projectExample, version: 2, lifecycle: spec.to }, warnings: [], changeSetId: CHANGE_SET_ID } },
      { name: 'illegal transition', status: 409, response: { ...problem('lifecycle_transition_invalid', 409, 'Lifecycle transition not allowed', 'This lifecycle change is not allowed.', path), from: 'complete', to: spec.to, allowedFrom: ['proposed'] } },
    ],
    problemStatuses: [404, 409, 422, 428],
    handler: async (ctx, input) => {
      const { reason, ...rest } = input.body;
      return write(await ctx.services.projects.action(ref(ctx), name, String(input.path.projectRef), { ...rest, ...(reason !== undefined ? { reason } : {}) }, ifMatch(ctx)));
    },
  });
};

// ---- attachments ------------------------------------------------------------------------------------------------

const attachmentPath = z.strictObject({ attachmentId: AttId });
const attachmentBase = (read: boolean, actions: ('create' | 'update' | 'delete')[] = []) => base({ area: 'attachments', read, entities: ['attachments'], actions });
const AttachmentOut = AttachmentView;

export const attachmentsList: OperationDef = defineOperation({
  ...attachmentBase(true),
  name: 'attachments.list',
  summary: 'List the attachments of a project',
  description: 'In creation order; filter `kind`. `note` is omitted under presentation.',
  input: { path: projectRefPath, query: z.strictObject({ kind: AttachmentKind.optional(), audience: Audience }) },
  output: z.array(AttachmentOut),
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'GET', path: '/projects/{projectRef}/attachments', successStatus: 200 },
  examples: [{ name: 'attachments', request: { path: { projectRef: 'alpha-upgrade' } }, response: { data: [attachmentExample] } }],
  problemStatuses: [404],
  handler: async (ctx, input) => {
    const out = await ctx.services.attachments.list(ref(ctx), String(input.path.projectRef), { kind: input.query.kind as string | undefined });
    return { data: out.rows };
  },
});

export const attachmentsCreate: OperationDef = defineOperation({
  ...attachmentBase(false, ['create']),
  name: 'attachments.create',
  summary: 'Attach a link to a project',
  description: 'Links only: `http` and `https` (a `wiki` attachment holds a path ending in `.md`). The URL is stored and never fetched.',
  input: { path: projectRefPath, body: z.strictObject({ title: z.string(), url: z.string().max(2048), kind: AttachmentKind, note: z.string().nullable().optional(), reason: Reason }) },
  output: AttachmentOut,
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'POST', path: '/projects/{projectRef}/attachments', successStatus: 201 },
  examples: [
    { name: 'create', request: { path: { projectRef: 'alpha-upgrade' }, body: { title: 'Charter', url: 'https://example.test/charter', kind: 'link' } }, response: { data: attachmentExample, warnings: [], changeSetId: CHANGE_SET_ID } },
    invalid('/api/v1/projects/alpha-upgrade/attachments', 'invalid_format', '/url'),
  ],
  problemStatuses: [404, 422],
  handler: async (ctx, input) => {
    const { data, reason } = withoutReason(input.body);
    if (data.note === undefined) data.note = ATTACHMENT_DEFAULTS.note;
    const w = await ctx.services.attachments.create(ref(ctx), String(input.path.projectRef), data, reason);
    return write(w, { location: `/api/v1/attachments/${String(w.view.id)}` });
  },
});

export const attachmentsGet: OperationDef = defineOperation({
  ...attachmentBase(true),
  name: 'attachments.get',
  summary: 'Read one attachment',
  description: 'The attachment with its version. `note` is omitted under presentation.',
  input: { path: attachmentPath, query: z.strictObject({ audience: Audience }) },
  output: AttachmentOut,
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'GET', path: '/attachments/{attachmentId}', successStatus: 200 },
  examples: [{ name: 'attachment', request: { path: { attachmentId: ATTACHMENT_ID } }, response: { data: attachmentExample } }],
  problemStatuses: [404],
  handler: async (ctx, input) => {
    const { view, etag } = await ctx.services.attachments.get(ref(ctx), String(input.path.attachmentId));
    return { data: view, etag };
  },
});

export const attachmentsUpdate: OperationDef = defineOperation({
  ...attachmentBase(false, ['update']),
  name: 'attachments.update',
  summary: 'Change an attachment',
  description: 'Patches `title`, `url`, `kind` or `note`. The project cannot be changed.',
  input: { path: attachmentPath, body: z.strictObject({ title: z.string().optional(), url: z.string().max(2048).optional(), kind: AttachmentKind.optional(), note: z.string().nullable().optional(), reason: Reason }) },
  output: AttachmentOut,
  concurrency: 'if_match',
  audience: 'redacts',
  rest: { method: 'PATCH', path: '/attachments/{attachmentId}', successStatus: 200 },
  examples: [
    { name: 'retitle', request: { path: { attachmentId: ATTACHMENT_ID }, body: { title: 'Charter v2' } }, response: { data: { ...attachmentExample, version: 2, title: 'Charter v2' }, warnings: [], changeSetId: CHANGE_SET_ID } },
    staleVersion(`/api/v1/attachments/${ATTACHMENT_ID}`),
  ],
  problemStatuses: [404, 409, 422, 428],
  handler: async (ctx, input) => {
    const { data, reason } = withoutReason(input.body);
    return write(await ctx.services.attachments.update(ref(ctx), String(input.path.attachmentId), data, ifMatch(ctx), reason));
  },
});

export const attachmentsDelete: OperationDef = defineOperation({
  ...attachmentBase(false, ['delete']),
  name: 'attachments.delete',
  summary: 'Remove an attachment',
  description: 'Removes the link record. A token needs a `reason` (query parameter).',
  input: { path: attachmentPath, query: z.strictObject({ reason: Reason }) },
  output: z.strictObject({ id: AttId, deleted: z.literal(true) }),
  concurrency: 'if_match',
  rest: { method: 'DELETE', path: '/attachments/{attachmentId}', successStatus: 200 },
  examples: [{ name: 'deleted', request: { path: { attachmentId: ATTACHMENT_ID } }, response: { data: { id: ATTACHMENT_ID, deleted: true }, warnings: [], changeSetId: CHANGE_SET_ID } }, staleVersion(`/api/v1/attachments/${ATTACHMENT_ID}`)],
  problemStatuses: [404, 409, 428],
  handler: async (ctx, input) => deleted(String(input.path.attachmentId), await ctx.services.attachments.delete(ref(ctx), String(input.path.attachmentId), ifMatch(ctx), input.query.reason as string | undefined)),
});

// ---- changes.preview and changes.apply --------------------------------------------------------------------------

const ChangeRequest = makeChangeSetRequestSchema(PRODUCTION_ENTITIES.names()).extend({ previewHash: z.string().regex(/^ph_[0-9a-f]{16}$/, 'not a preview hash').optional() });
const ChangeResultRow = z.strictObject({ index: z.int().min(0), op: z.enum(['create', 'update', 'delete']), entity: z.string(), id: z.string(), tempId: z.string().optional(), versionBefore: z.int().nullable(), versionAfter: z.int().nullable() });
const SideEffect = z.strictObject({ entity: z.string(), id: z.string(), field: z.string(), before: z.unknown(), after: z.unknown() });
const ProblemItem = z.object({ source: z.string(), path: z.string(), code: z.string(), message: z.string() }).catchall(z.unknown());
const WarningItem = z.object({ code: z.string(), severity: z.literal('warning'), message: z.string() }).catchall(z.unknown());
const ChangePreview = z.strictObject({
  valid: z.boolean(),
  errors: z.array(ProblemItem),
  warnings: z.array(WarningItem),
  results: z.array(ChangeResultRow),
  records: z.array(z.strictObject({ index: z.int().min(0), op: z.string(), entity: z.string(), id: z.string(), label: z.string(), changes: z.array(z.strictObject({ path: z.string(), before: z.unknown(), after: z.unknown() })) })),
  idMap: z.record(z.string(), z.string()),
  sideEffects: z.array(SideEffect),
  impact: ChangePreviewImpact.nullable(),
  requiredScopes: z.array(z.enum(['read', 'propose', 'status', 'plan:write', 'admin'])),
  previewHash: z.string().regex(/^ph_[0-9a-f]{16}$/),
});
const ChangeSetResult = z.strictObject({
  changeSetId: z.string().nullable(),
  seq: z.int().nullable(),
  at: z.string().nullable(),
  entities: z.array(z.strictObject({ entityType: z.string(), entityId: z.string(), projectId: z.string().nullable(), action: z.enum(['create', 'update', 'delete', 'restore']), versionBefore: z.int().nullable(), versionAfter: z.int().nullable() })),
  results: z.array(ChangeResultRow),
  idMap: z.record(z.string(), z.string()),
  sideEffects: z.array(SideEffect),
  undoable: z.boolean(),
});

const previewBody = { operations: [{ op: 'update', entity: 'projects', id: PROJECT_ID, expectedVersion: 1, data: { rank: 1 } }] };
const resultRow = { index: 0, op: 'update', entity: 'projects', id: PROJECT_ID, versionBefore: 1, versionAfter: 2 };
const projectsChangeScope = ['plan:write'];

export const changesPreview: OperationDef = defineOperation({
  ...base({ area: 'changes', read: true, group: 'G05', entities: [] }),
  name: 'changes.preview',
  rateLimit: 'heavy', // SEC-210, API-080: a preview runs the engine over the plan
  summary: 'Preview a change set',
  description:
    'Applies the operations to the current data without writing anything and returns the validation members of `ChangePreview`: `valid`, `errors`, `warnings`, `results`, `records`, `idMap`, `sideEffects`, `requiredScopes` and the `previewHash` that `changes.apply` accepts. `valid: false` is still 200; a malformed list is 422 and a stale `expectedVersion` is 409. `impact` is the engine before-and-after of the change (finish changes, schedule notes, health, tracker counts, load cells with whether each is over-allocated before and after, project work, size bands; API-141, API-188), null when `valid` is false. The schedule notes, the health and the load cells cover every month in which anyone has load, not only the default window. `expand=load` adds `impact.loadAfter`: what the change makes of the lines of `plan.load` in the default window (the cells that differ, with their new or changed lines and pauses and the ones that are gone; anything else stays as `plan.load` gives it). `settings` operations, project and person deletes, the restore form and the archive form of a project (`update` with `archived`, OWN-D148) may be previewed here and are applied only by their dedicated operations.',
  input: { body: ChangeRequest, query: z.strictObject({ expand: z.enum(['load']).optional() }) },
  output: ChangePreview,
  concurrency: 'none',
  rest: { method: 'POST', path: '/changes/preview', successStatus: 200 },
  examples: [
    {
      name: 'preview', request: { body: previewBody },
      response: { data: { valid: true, errors: [], warnings: [], results: [resultRow], records: [{ index: 0, op: 'update', entity: 'projects', id: PROJECT_ID, label: 'Alpha Upgrade', changes: [{ path: '/rank', before: 2, after: 1 }] }], idMap: {}, sideEffects: [{ entity: 'projects', id: 'prj_01JD5K8Q2M7R4T9W3XAB6C0DE1', field: 'rank', before: 1, after: 2 }], impact: null, requiredScopes: projectsChangeScope, previewHash: 'ph_0123456789abcdef' } },
    },
    staleVersion('/api/v1/changes/preview'),
  ],
  problemStatuses: [409, 422],
  handler: async (ctx, input) => ({ data: await ctx.services.changeRequests.preview(ref(ctx), input.body, { loadAfter: input.query.expand === 'load' }) }),
});

export const changesApply: OperationDef = defineOperation({
  ...base({ area: 'changes', read: false, entities: ['projects', 'attachments', 'people', 'goals', 'groups', 'events'], actions: ['create', 'update', 'delete'] }),
  name: 'changes.apply',
  summary: 'Apply a change set',
  description:
    'Applies 1 to 500 operations atomically (all or nothing). A later operation may name a record created earlier as `"@tempId"`. `previewHash` (from `changes.preview`) is checked against the request on current data: a different hash is 409 `preview_changed` and nothing is written. A `settings` operation, a project or person delete, the restore form and the archive form of a project (`update` with `archived`, OWN-D148) are refused whole with 403 `entity_not_allowed`; an operation on an archived project or on anything it holds is refused with 422 `project.archived`; `visibility` and `restrictedTo` need a session (403 `session_required`). A token needs a `reason` of 5 to 500 characters. Send an `Idempotency-Key`.',
  input: { body: ChangeRequest },
  output: ChangeSetResult,
  concurrency: 'none',
  rest: { method: 'POST', path: '/changes', successStatus: 201 },
  examples: [
    {
      name: 'apply', request: { body: { ...previewBody, reason: 'Move Alpha to the top.', previewHash: 'ph_0123456789abcdef' } },
      response: { data: { changeSetId: CHANGE_SET_ID, seq: 12, at: NOW, entities: [{ entityType: 'projects', entityId: PROJECT_ID, projectId: PROJECT_ID, action: 'update', versionBefore: 1, versionAfter: 2 }], results: [resultRow], idMap: {}, sideEffects: [], undoable: true }, warnings: [], changeSetId: CHANGE_SET_ID },
    },
    { name: 'preview changed', status: 409, response: problem('preview_changed', 409, 'Preview changed', 'The data changed since the preview; nothing was written.', '/api/v1/changes') },
    { name: 'not allowed here', status: 403, response: problem('entity_not_allowed', 403, 'Operation not allowed here', 'The change set contains an operation that only its dedicated operation may make; nothing was written.', '/api/v1/changes', [{ source: 'body', path: '/operations/0', code: 'entity_not_allowed', message: 'A settings operation is made only by its dedicated operation.', operationIndex: 0 }]) },
    invalid('/api/v1/changes', 'invalid_type', '/operations/0/data/rank'),
  ],
  problemStatuses: [403, 409, 422, 428],
  handler: async (ctx, input) => {
    const result = await ctx.services.changeRequests.apply(ref(ctx), input.body);
    const { warnings, records: _records, at, ...rest } = result;
    void _records;
    return { data: { ...rest, at: at ? at.toISOString() : null, undoable: true }, warnings, changeSetId: result.changeSetId };
  },
});

export const PROJECT_OPERATIONS: readonly OperationDef[] = [
  projectsListOp, projectsGet, projectsCreate, projectsUpdate, projectsDelete, projectsRestore, projectsArchive, projectsUnarchive, projectsRenameKey,
  actionOp('activate'), actionOp('pause'), actionOp('resume'), actionOp('complete'), actionOp('defer'), actionOp('cancel'), actionOp('reopen'),
  attachmentsList, attachmentsCreate, attachmentsGet, attachmentsUpdate, attachmentsDelete,
  changesPreview, changesApply,
];
