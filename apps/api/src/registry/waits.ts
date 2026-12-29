// OWN-D25: the waits operations (API section 3.5a). A wait is a pause in a work project: its start date and a number of working days are entered, its end date is calculated.
// Every write is a change set through the services; the handlers shape input and output only. Waits have no status, owner or allocation: a contributor token has nothing of its own
// to write here, so every write needs the planner role (as `tasks.create` does).
import { z } from 'zod';
import { WatId, WaitView, waitCreateShape, waitPatchShape } from '@pp/schema';
import { defineOperation } from './types.ts';
import type { OpContext, OperationDef, OperationInput } from './types.ts';
import type { ListSpec } from '../http/list.ts';
import type { ProjectContext } from '../services/projects/projects.ts';
import { Reason, base, ifMatch, problem, withoutReason, write, wireExample } from './reference.ts';

const ref = (ctx: OpContext): ProjectContext => ({
  access: ctx.access, actor: ctx.actor, channel: ctx.channel, requestId: ctx.requestId, today: ctx.today, audience: ctx.audience, ...(ctx.session ? { session: ctx.session } : {}),
});

const PROJECT_ID = 'prj_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const WAIT_ID = 'wat_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const CHANGE_SET_ID = 'chg_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const projectRefPath = z.strictObject({ projectRef: z.string().min(1).max(128) });
const waitPath = z.strictObject({ waitId: WatId });
const Audience = z.enum(['internal', 'presentation']).optional();

const waitExample = {
  id: WAIT_ID, ...wireExample, projectId: PROJECT_ID, name: 'Vendor approval', description: null, startDate: '2027-03-01', days: 10, firstDay: '2027-03-01', endDate: '2027-03-12',
};
const staleVersion = (path: string) => ({ name: 'stale version', status: 409, response: problem('version_conflict', 409, 'Version conflict', 'The wait changed since you read it.', path) });
const missingIfMatch = (path: string) => ({ name: 'if-match missing', status: 428, response: problem('precondition_required', 428, 'Precondition required', 'The If-Match header is required.', path) });
const invalid = (path: string, code: string, field: string) => ({ name: 'invalid', status: 422, response: problem('validation', 422, 'Validation failed', 'The request has 1 error.', path, [{ source: 'body', path: field, code, message: 'Invalid value.' }]) });
const rows = (data: unknown[]) => ({ data, page: { limit: 50, nextCursor: null, hasMore: false } });

const waitFilters: ListSpec['filters'] = { startDate: { type: 'plandate' } };
const waitsListSpec: ListSpec = { sortable: ['startDate', 'name'], defaultSort: 'startDate', filters: waitFilters, textFields: ['name', 'description'] };
const waitsQuerySpec: ListSpec = { ...waitsListSpec, filters: { ...waitFilters, projectId: { type: 'string' } } };
const waitBase = (read: boolean, actions: ('create' | 'update' | 'delete')[] = []) => base({ area: 'waits', read, entities: ['waits'], actions });

const WHAT = 'A wait is a pause in a work project: its allocated people do no work on its days. It covers `days` consecutive working days (Monday to Friday, less the US holidays the plan leaves out) from `startDate`, or from the next working day when `startDate` is a weekend day or a holiday. `firstDay` and `endDate` are calculated and returned, never entered. A wait moves the project\'s End date out by the working days it removes from the work, and holds the End date until its own end when that is later than the work and the last dated milestone; milestones and deadlines never move.';

export const waitsList: OperationDef = defineOperation({
  ...waitBase(true),
  name: 'waits.list',
  summary: 'List the waits of a project',
  description: `${WHAT} In start-date order (default) or by \`name\`. Filter \`startDate\` (with \`.lte\` and \`.gte\`); \`q\` searches the name and the description.`,
  input: { path: projectRefPath, query: z.strictObject({ audience: Audience }) },
  output: z.array(WaitView),
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'GET', path: '/projects/{projectRef}/waits', successStatus: 200 },
  list: waitsListSpec,
  examples: [{ name: 'waits', request: { path: { projectRef: 'alpha-upgrade' } }, response: rows([waitExample]) }],
  problemStatuses: [404],
  handler: async (ctx, input) => {
    const out = await ctx.services.waits.list(ref(ctx), String(input.path.projectRef), { list: input.list as NonNullable<OperationInput['list']>, spec: waitsListSpec });
    return { data: out.rows, page: out.page, ...(out.meta ? { meta: out.meta } : {}) };
  },
});

export const waitsQuery: OperationDef = defineOperation({
  ...waitBase(true),
  name: 'waits.query',
  summary: 'Query waits across projects',
  description: 'The filters of `waits.list` plus `projectId`. `?startDate.gte=2027-03-01&startDate.lte=2027-03-31` is the waits that start in March; the calculated `endDate` is not a filter, so read it from each row.',
  input: { query: z.strictObject({ audience: Audience }) },
  output: z.array(WaitView),
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'GET', path: '/waits', successStatus: 200 },
  list: waitsQuerySpec,
  examples: [{ name: 'a month', response: rows([waitExample]) }],
  handler: async (ctx, input) => {
    const out = await ctx.services.waits.query(ref(ctx), { list: input.list as NonNullable<OperationInput['list']>, spec: waitsQuerySpec });
    return { data: out.rows, page: out.page, ...(out.meta ? { meta: out.meta } : {}) };
  },
});

export const waitsGet: OperationDef = defineOperation({
  ...waitBase(true),
  name: 'waits.get',
  summary: 'Read one wait',
  description: 'The wait with its version, its calculated `firstDay` and `endDate`.',
  input: { path: waitPath, query: z.strictObject({ audience: Audience }) },
  output: WaitView,
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'GET', path: '/waits/{waitId}', successStatus: 200 },
  examples: [
    { name: 'wait', request: { path: { waitId: WAIT_ID } }, response: { data: waitExample } },
    { name: 'unknown', status: 404, response: problem('not_found', 404, 'Not found', 'No such resource.', `/api/v1/waits/${WAIT_ID}`) },
  ],
  problemStatuses: [404],
  handler: async (ctx, input) => {
    const out = await ctx.services.waits.get(ref(ctx), String(input.path.waitId));
    return { data: out.view, etag: out.etag, ...(out.meta ? { meta: out.meta } : {}) };
  },
});

export const waitsCreate: OperationDef = defineOperation({
  ...waitBase(false, ['create']),
  name: 'waits.create',
  summary: 'Add a wait to a project',
  description: `${WHAT} \`name\` (what is being waited for), \`startDate\` and \`days\` are required; \`days\` is a whole number from 1 to 1305 (\`wait.days_invalid\`, a fraction is refused). A wait on an event project is 422 \`wait.on_event_project\`. The response lists nothing about the End date; run it as a dry run through \`changes.preview\` to read \`finishChanges\`.`,
  input: { path: projectRefPath, body: waitCreateShape.omit({ projectId: true }).extend({ reason: Reason }) },
  output: WaitView,
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'POST', path: '/projects/{projectRef}/waits', successStatus: 201 },
  examples: [
    { name: 'create', request: { path: { projectRef: 'alpha-upgrade' }, body: { name: 'Vendor approval', startDate: '2027-03-01', days: 10 } }, response: { data: waitExample, warnings: [], changeSetId: CHANGE_SET_ID } },
    invalid('/api/v1/projects/alpha-upgrade/waits', 'wait.days_invalid', '/operations/0/data/days'),
  ],
  problemStatuses: [404, 422],
  handler: async (ctx, input) => {
    const { data, reason } = withoutReason(input.body);
    const w = await ctx.services.waits.create(ref(ctx), String(input.path.projectRef), data, reason);
    return write(w, { location: `/api/v1/waits/${String(w.view.id)}` });
  },
});

export const waitsUpdate: OperationDef = defineOperation({
  ...waitBase(false, ['update']),
  name: 'waits.update',
  summary: 'Change a wait',
  description: 'Patches the wait; the rules of `waits.create` apply to the result. `projectId` never changes (422 `immutable_field`). Changing `startDate` or `days` moves the calculated end date and so can move the project\'s End date. A token needs a `reason`.',
  input: { path: waitPath, body: waitPatchShape.extend({ reason: Reason }) },
  output: WaitView,
  concurrency: 'if_match',
  audience: 'redacts',
  rest: { method: 'PATCH', path: '/waits/{waitId}', successStatus: 200 },
  examples: [
    { name: 'lengthen', request: { path: { waitId: WAIT_ID }, body: { days: 15, reason: 'The vendor asked for more time.' } }, response: { data: { ...waitExample, version: 2, days: 15, endDate: '2027-03-19' }, warnings: [], changeSetId: CHANGE_SET_ID } },
    staleVersion(`/api/v1/waits/${WAIT_ID}`),
    missingIfMatch(`/api/v1/waits/${WAIT_ID}`),
    invalid(`/api/v1/waits/${WAIT_ID}`, 'immutable_field', '/projectId'),
  ],
  problemStatuses: [404, 409, 422, 428],
  handler: async (ctx, input) => {
    const { data, reason } = withoutReason(input.body);
    return write(await ctx.services.waits.update(ref(ctx), String(input.path.waitId), data, ifMatch(ctx), reason));
  },
});

export const waitsDelete: OperationDef = defineOperation({
  ...waitBase(false, ['delete']),
  name: 'waits.delete',
  summary: 'Delete a wait',
  description: 'A hard delete; the audit record keeps the prior document, so undo brings it back. Nothing references a wait. A token needs a `reason` (query parameter).',
  input: { path: waitPath, query: z.strictObject({ reason: Reason }) },
  output: z.strictObject({ id: WatId, deleted: z.literal(true) }),
  concurrency: 'if_match',
  rest: { method: 'DELETE', path: '/waits/{waitId}', successStatus: 200 },
  examples: [
    { name: 'deleted', request: { path: { waitId: WAIT_ID }, query: { reason: 'The approval came early.' } }, response: { data: { id: WAIT_ID, deleted: true }, warnings: [], changeSetId: CHANGE_SET_ID } },
    staleVersion(`/api/v1/waits/${WAIT_ID}`),
  ],
  problemStatuses: [404, 409, 428],
  handler: async (ctx, input) => {
    const out = await ctx.services.waits.delete(ref(ctx), String(input.path.waitId), ifMatch(ctx), input.query.reason as string | undefined);
    return { data: { id: out.view.id, deleted: true }, changeSetId: out.changeSetId, warnings: out.warnings };
  },
});

export const WAIT_OPERATIONS: readonly OperationDef[] = [waitsList, waitsQuery, waitsGet, waitsCreate, waitsUpdate, waitsDelete];
