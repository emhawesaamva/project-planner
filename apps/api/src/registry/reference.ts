// P2: the reference-data operations (API section 3.3, 3.9): settings, people and availability, goals, groups, calendar
// windows and `lookup.reference`. Every write is a change set through the services; the handlers only shape input and
// output. MCP bindings arrive with P12 (`mcp: null` here). Role, scope and group are recorded and unused (REL-118).
import { z } from 'zod';
import {
  CapacityRow, EventView, EvtId, GolId, GoalView, GrpId, GroupView, PerId, PersonKind, PersonView, SettingsView, SizeBand, isRealPlanDate, settingsFields, settingsPatchFields,
} from '@pp/schema';
import { defineOperation } from './types.ts';
import type { Area, AuthzGroup, OpContext, OpResult, OperationDef, OperationInput, Role, Scope } from './types.ts';
import type { ListSpec } from '../http/list.ts';
import type { RefContext, Written } from '../services/reference/context.ts';
import { LOOKUP_KINDS } from '../services/reference/lookup.ts';
import { eventsDef, peopleDef, goalsDef, groupsDef } from '../entities/reference.ts';

// ---- shared pieces ----------------------------------------------------------------------------------------------

const requestId = 'req_01JD5K8Q2M7R4T9W3XAB6C0DEF';
export const problem = (code: string, status: number, title: string, detail: string, instance: string, errors?: unknown[]) => ({
  type: `urn:pp:problem:${code}`, title, status, detail, instance, code, requestId, ...(errors ? { errors } : {}),
});

const ref = (ctx: OpContext): RefContext => ({
  access: ctx.access, actor: ctx.actor, channel: ctx.channel, requestId: ctx.requestId, today: ctx.today, ...(ctx.session ? { session: ctx.session } : {}),
});

export const Reason = z.string().min(1).max(1000).optional();
export const Bool = z.enum(['true', 'false']);
const Deleted = z.strictObject({ id: z.string(), deleted: z.literal(true) });
const FROM = z.string().regex(/^(start|\d{4}-\d{2}-\d{2})$/, 'a plan date (YYYY-MM-DD) or start');

export const write = (w: Written, extra: Partial<OpResult> = {}): OpResult => {
  // OWN-D50: a write that changed another document (a sized task clears its project's size) reports it in `meta.sideEffects`, as a delete with detach does
  const sideEffects = w.sideEffects && w.sideEffects.length > 0 ? { sideEffects: w.sideEffects } : {};
  const loadImpact = w.loadImpact ? { loadImpact: w.loadImpact.value, ...(w.loadImpact.truncated ? { truncated: ['/meta/loadImpact/changedCells'] } : {}) } : {};
  const meta = { ...loadImpact, ...sideEffects };
  return { data: w.view, etag: w.etag, changeSetId: w.changeSetId, warnings: w.warnings, ...(Object.keys(meta).length > 0 ? { meta } : {}), ...extra };
};
export const deleted = (id: string, w: Written<{ id: string; deleted: true }>): OpResult => ({ data: { id, deleted: true }, changeSetId: w.changeSetId, warnings: w.warnings, ...(w.sideEffects && w.sideEffects.length > 0 ? { meta: { sideEffects: w.sideEffects } } : {}) });
export const withoutReason = (body: Record<string, unknown>): { data: Record<string, unknown>; reason: string | undefined } => {
  const { reason, ...data } = body;
  return { data, reason: reason as string | undefined };
};
export const ifMatch = (ctx: OpContext): number => ctx.ifMatch as number; // the adapter answers 428 before the handler when it is missing

export interface Base { area: Area; read: boolean; group?: AuthzGroup; role?: Role; scopes?: Scope[]; entities: string[]; actions?: ('create' | 'update' | 'delete' | 'restore')[] }
export const base = (b: Base) => ({
  area: b.area,
  mcp: null,
  planWrite: !b.read && b.group !== 'G10',
  audience: 'n/a' as const,
  asOf: false,
  since: '1.0',
  outputKind: 'json' as const,
  mutating: !b.read,
  rateLimit: b.read ? ('read' as const) : ('write' as const),
  authz: b.read
    ? { minRole: 'viewer' as Role, scopes: ['read'] as Scope[], group: 'G03' as AuthzGroup, restricted: 'n/a' as const }
    : { minRole: (b.role ?? 'planner') as Role, scopes: b.scopes ?? (['plan:write'] as Scope[]), group: (b.group ?? 'G09') as AuthzGroup, restricted: 'n/a' as const },
  audit: b.read ? ('none' as const) : { entities: b.entities, actions: b.actions ?? ['create', 'update', 'delete'] },
  idempotency: b.read ? ('natural' as const) : ('key' as const),
});

export const NOW = '2026-12-04T09:30:00.000Z';
export const wireExample = { version: 1, createdAt: NOW, createdBy: 'usr_owner', updatedAt: NOW, updatedBy: 'usr_owner' };

// ---- settings ---------------------------------------------------------------------------------------------------

const settingsExample = {
  id: 'settings', ...wireExample, installationName: 'Example Team', timezone: 'America/New_York', fiscalYearStartMonth: 10, windowMonths: 12, hoursPerDay: 6,
  dependencySoonDays: 14, horizonNotes: [], sizeBands: [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 30 }, { size: 'L', maxDays: 60 }, { size: 'XL', maxDays: null }],
  loadBands: [0.75, 0.9, 1.1, 1.3, 1.5], peopleOrder: [], unitDisplay: 'days', staleDaysDefault: 14, jiraBaseUrl: null, schemaVersion: 2,
};

export const settingsGet: OperationDef = defineOperation({
  ...base({ area: 'settings', read: true, entities: [] }),
  name: 'settings.get',
  summary: 'Read the settings',
  description: 'The singleton settings document with its version (the `ETag`, the `If-Match` of `settings.update`).',
  input: {},
  output: SettingsView,
  concurrency: 'none',
  rest: { method: 'GET', path: '/settings', successStatus: 200 },
  examples: [{ name: 'settings', response: { data: settingsExample } }],
  handler: async (ctx) => {
    const { view, etag } = await ctx.services.settings.get(ref(ctx));
    return { data: view, etag };
  },
});

export const settingsUpdate: OperationDef = defineOperation({
  ...base({ area: 'settings', read: false, entities: ['settings'], actions: ['update'] }),
  name: 'settings.update',
  summary: 'Change settings',
  description:
    'Patches any settings field except `schemaVersion`; every update is a change set. A token needs a `reason` of 5 to 500 characters (owner ruling Z13). A token must also send the `previewHash` of a `changes.preview` of the same update (the same one-operation change set, with the `expectedVersion` of the `If-Match` and the same `reason`): without it 428 `precondition_required`, with a stale one 409 `preview_changed` (owner rulings Z13, Z15).',
  input: { body: z.strictObject(settingsPatchFields).partial().extend({ reason: Reason, previewHash: z.string().regex(/^ph_[0-9a-f]{16}$/, 'not a preview hash').optional() }) },
  output: SettingsView,
  concurrency: 'if_match',
  rest: { method: 'PATCH', path: '/settings', successStatus: 200 },
  examples: [
    { name: 'rename', request: { body: { installationName: 'Platform Team', reason: 'Renamed for the new fiscal year.' } }, response: { data: { ...settingsExample, version: 2, installationName: 'Platform Team' }, warnings: [], changeSetId: 'chg_01JD5K8Q2M7R4T9W3XAB6C0DEF' } },
    { name: 'stale version', status: 409, response: problem('version_conflict', 409, 'Version conflict', 'The settings changed since you read them.', '/api/v1/settings') },
    { name: 'invalid value', status: 422, response: problem('validation', 422, 'Validation failed', 'The request has 1 error.', '/api/v1/settings', [{ source: 'body', path: '/windowMonths', code: 'settings.invalid', message: 'out of range from 1 to 36' }]) },
    { name: 'if-match missing', status: 428, response: problem('precondition_required', 428, 'Precondition required', 'The If-Match header is required.', '/api/v1/settings') },
  ],
  problemStatuses: [409, 422, 428],
  handler: async (ctx, input) => {
    const { data: withHash, reason } = withoutReason(input.body);
    const { previewHash, ...data } = withHash;
    return write(await ctx.services.settings.update(ref(ctx), { patch: data, ifMatch: ifMatch(ctx), reason, previewHash: previewHash as string | undefined }));
  },
});

// ---- people -----------------------------------------------------------------------------------------------------

const PersonOut = PersonView;
const PersonListed = PersonView.extend({ capacityNow: z.number().nullable().optional(), openAssignments: z.int().min(0).optional() });
const rowsIn = z.array(CapacityRow.partial()).max(200);
const normRows = (rows: unknown): Record<string, unknown>[] => (rows as { from?: string | null; percent?: number | null; note?: string | null }[]).map((row) => ({ from: row.from ?? null, percent: row.percent ?? null, note: row.note ?? null }));
const personPath = z.strictObject({ personId: PerId });
const personExample = { id: 'per_01JD5K8Q2M7R4T9W3XAB6C0DEF', ...wireExample, name: 'Avery', fullName: 'Avery Example', kind: 'team', active: true, title: null, team: 'Platform', company: 'Example Corp', aliases: [], color: null, wikiPage: null, capacity: [{ from: null, percent: 100, note: null }], deletedAt: null };
const PERSON_ID = 'per_01JD5K8Q2M7R4T9W3XAB6C0DEF';

const peopleList: ListSpec = {
  sortable: ['order', 'name'],
  defaultSort: 'order',
  filters: { kind: { type: 'string', values: PersonKind.options }, active: { type: 'boolean' }, team: { type: 'string' } },
  textFields: ['name', 'fullName', 'aliases', 'company'], // OWN-D59: q also matches the company
};

export const peopleListOp: OperationDef = defineOperation({
  ...base({ area: 'people', read: true, entities: [] }),
  name: 'people.list',
  summary: 'List people',
  description: 'Sorted by `order` (the order of `settings.peopleOrder`, then name) or `name`. `include=counts` adds `capacityNow` (availability today as a percentage, null when not set) and `openAssignments`. `email` is never returned to a token.',
  input: { query: z.strictObject({ include: z.enum(['counts']).optional(), includeDeleted: Bool.optional() }) },
  output: z.array(PersonListed),
  concurrency: 'none',
  rest: { method: 'GET', path: '/people', successStatus: 200 },
  list: peopleList,
  examples: [{ name: 'people', response: { data: [personExample], page: { limit: 50, nextCursor: null, hasMore: false } } }],
  handler: async (ctx, input) => {
    const out = await ctx.services.people.list(ref(ctx), { list: input.list as NonNullable<OperationInput['list']>, spec: peopleList, counts: input.query.include === 'counts', includeDeleted: input.query.includeDeleted === 'true' });
    return { data: out.rows, page: out.page };
  },
});

export const peopleGet: OperationDef = defineOperation({
  ...base({ area: 'people', read: true, entities: [] }),
  name: 'people.get',
  summary: 'Read one person',
  description: 'The person with the whole availability history (`capacity[]`). A deleted person is 404 unless `includeDeleted=true`.',
  input: { path: personPath, query: z.strictObject({ includeDeleted: Bool.optional() }) },
  output: PersonOut,
  concurrency: 'none',
  rest: { method: 'GET', path: '/people/{personId}', successStatus: 200 },
  examples: [{ name: 'person', request: { path: { personId: PERSON_ID } }, response: { data: personExample } }],
  problemStatuses: [404],
  handler: async (ctx, input) => {
    const { view, etag } = await ctx.services.people.get(ref(ctx), String(input.path.personId), input.query.includeDeleted === 'true');
    return { data: view, etag };
  },
});

const personCreateBody = peopleDef.createSchema.extend({ capacity: rowsIn.optional(), reason: Reason });
const personPatchBody = peopleDef.patchSchema.extend({ capacity: rowsIn.optional(), reason: Reason });

export const peopleCreate: OperationDef = defineOperation({
  ...base({ area: 'people', read: false, entities: ['people'], actions: ['create'] }),
  name: 'people.create',
  summary: 'Add a person',
  description: 'The person sorts after those listed in `settings.peopleOrder` until `people.reorder`. Names and aliases are unique case-insensitively (409 `duplicate`). `capacity` rows may leave `from`, `percent` and `note` out; a stakeholder has none (`person.stakeholder_capacity`).',
  input: { body: personCreateBody },
  output: PersonOut,
  concurrency: 'none',
  rest: { method: 'POST', path: '/people', successStatus: 201 },
  examples: [
    { name: 'create', request: { body: { name: 'Avery', kind: 'team', team: 'Platform' } }, response: { data: personExample, warnings: [], changeSetId: 'chg_01JD5K8Q2M7R4T9W3XAB6C0DEF' } },
    { name: 'duplicate name', status: 409, response: problem('duplicate', 409, 'Duplicate', 'This name is already used.', '/api/v1/people', [{ source: 'body', path: '/name', code: 'person.name_duplicate', message: 'This name is already used.' }]) },
  ],
  problemStatuses: [409, 422],
  handler: async (ctx, input) => {
    const { data, reason } = withoutReason(input.body);
    if (data.capacity !== undefined) data.capacity = normRows(data.capacity);
    const w = await ctx.services.people.create(ref(ctx), data, reason);
    return write(w, { location: `/api/v1/people/${String(w.view.id)}` });
  },
});

export const peopleUpdate: OperationDef = defineOperation({
  ...base({ area: 'people', read: false, entities: ['people'], actions: ['update'] }),
  name: 'people.update',
  summary: 'Change a person',
  description: 'Patches the person. `kind` `project-manager` changes no allocation, work or End date: it only takes the person out of the load bands and the over-allocation checks. `kind` `stakeholder` means no capacity: the capacity rows are removed in the same change (warning `person.capacity_removed`), their assignments count for nothing (warning `person.stakeholder_assigned` names the projects), and `capacity` rows are refused (`person.stakeholder_capacity`). `capacity` replaces the whole availability history (the server sorts it). `include=loadImpact` adds `meta.loadImpact`: the load cells the change moved (API-183).',
  input: { path: personPath, query: z.strictObject({ include: z.enum(['loadImpact']).optional() }), body: personPatchBody },
  output: PersonOut,
  concurrency: 'if_match',
  rest: { method: 'PATCH', path: '/people/{personId}', successStatus: 200 },
  examples: [
    { name: 'rename', request: { path: { personId: PERSON_ID }, body: { team: 'Core' } }, response: { data: { ...personExample, version: 2, team: 'Core' }, warnings: [], changeSetId: 'chg_01JD5K8Q2M7R4T9W3XAB6C0DEF' } },
    { name: 'project manager', request: { path: { personId: PERSON_ID }, body: { kind: 'project-manager' } }, response: { data: { ...personExample, version: 2, kind: 'project-manager' }, warnings: [], changeSetId: 'chg_01JD5K8Q2M7R4T9W3XAB6C0DEF' } },
    { name: 'if-match missing', status: 428, response: problem('precondition_required', 428, 'Precondition required', 'The If-Match header is required.', `/api/v1/people/${PERSON_ID}`) },
  ],
  problemStatuses: [404, 409, 422, 428],
  handler: async (ctx, input) => {
    const { data, reason } = withoutReason(input.body);
    if (data.capacity !== undefined) data.capacity = normRows(data.capacity);
    return write(await ctx.services.people.update(ref(ctx), String(input.path.personId), data, ifMatch(ctx), reason, input.query.include as 'loadImpact' | undefined));
  },
});

export const peopleDelete: OperationDef = defineOperation({
  ...base({ area: 'people', read: false, group: 'G10', role: 'owner', scopes: ['admin'], entities: ['people', 'settings'], actions: ['delete'] }),
  name: 'people.delete',
  summary: 'Delete a person',
  description: 'A soft delete: refused (409 `in_use`) while an assignment, a task, milestone or dependency owner or a user links the person; set `active: false` instead. Removes the id from `peopleOrder`. A token needs a `reason` (query parameter).',
  input: { path: personPath, query: z.strictObject({ reason: Reason }) },
  output: Deleted,
  concurrency: 'if_match',
  rest: { method: 'DELETE', path: '/people/{personId}', successStatus: 200 },
  examples: [
    { name: 'deleted', request: { path: { personId: PERSON_ID }, query: { reason: 'Left the team.' } }, response: { data: { id: PERSON_ID, deleted: true }, warnings: [], changeSetId: 'chg_01JD5K8Q2M7R4T9W3XAB6C0DEF' } },
    { name: 'in use', status: 409, response: problem('in_use', 409, 'In use', 'The person is still referenced; set active to false instead.', `/api/v1/people/${PERSON_ID}`) },
  ],
  problemStatuses: [404, 409, 428],
  handler: async (ctx, input) => deleted(String(input.path.personId), await ctx.services.people.delete(ref(ctx), String(input.path.personId), ifMatch(ctx), input.query.reason as string | undefined)),
});

export const peopleRestore: OperationDef = defineOperation({
  ...base({ area: 'people', read: false, group: 'G10', role: 'owner', scopes: ['admin'], entities: ['people'], actions: ['restore'] }),
  name: 'people.restore',
  summary: 'Restore a deleted person',
  description: 'Clears `deletedAt`; no If-Match. The id is not put back in `peopleOrder`. A token needs a `reason`.',
  input: { path: personPath, body: z.strictObject({ reason: Reason }) },
  output: PersonOut,
  concurrency: 'none',
  rest: { method: 'POST', path: '/people/{personId}/restore', successStatus: 200 },
  examples: [{ name: 'restored', request: { path: { personId: PERSON_ID }, body: { reason: 'Deleted by mistake.' } }, response: { data: personExample, warnings: [], changeSetId: 'chg_01JD5K8Q2M7R4T9W3XAB6C0DEF' } }],
  problemStatuses: [404, 409],
  handler: async (ctx, input) => write(await ctx.services.people.restore(ref(ctx), String(input.path.personId), input.body.reason as string | undefined)),
});

export const peopleReorder: OperationDef = defineOperation({
  ...base({ area: 'people', read: false, entities: ['settings'], actions: ['update'] }),
  name: 'people.reorder',
  summary: 'Set the order of people',
  description: 'Writes `settings.peopleOrder`; `personIds` is a permutation of the non-deleted people. No If-Match. In simple access mode the token may call it (REL-AC-18).',
  input: { body: z.strictObject({ personIds: z.array(PerId).max(500), reason: Reason }) },
  output: z.strictObject({ peopleOrder: z.array(PerId) }),
  concurrency: 'none',
  rest: { method: 'POST', path: '/people/reorder', successStatus: 200 },
  examples: [{ name: 'reorder', request: { body: { personIds: [PERSON_ID] } }, response: { data: { peopleOrder: [PERSON_ID] }, warnings: [], changeSetId: 'chg_01JD5K8Q2M7R4T9W3XAB6C0DEF' } }],
  problemStatuses: [422],
  handler: async (ctx, input) => {
    const w = await ctx.services.people.reorder(ref(ctx), input.body.personIds as string[], input.body.reason as string | undefined);
    return { data: w.view, changeSetId: w.changeSetId, warnings: w.warnings };
  },
});

const capacityPath = personPath.extend({ from: FROM });
const CapacityRows = z.array(CapacityRow);

export const peopleCapacityList: OperationDef = defineOperation({
  ...base({ area: 'people', read: true, entities: [] }),
  name: 'people.capacity.list',
  summary: 'List a person\'s availability history',
  description: 'The rows sorted with the null `from` first. Rows have no ids; a path addresses a row by `from` (`start` stands for null). The `ETag` is the person\'s version.',
  input: { path: personPath },
  output: CapacityRows,
  concurrency: 'none',
  rest: { method: 'GET', path: '/people/{personId}/capacity', successStatus: 200 },
  examples: [{ name: 'rows', request: { path: { personId: PERSON_ID } }, response: { data: [{ from: null, percent: 100, note: null }, { from: '2027-01-04', percent: 80, note: 'Part time' }] } }],
  problemStatuses: [404],
  handler: async (ctx, input) => {
    const { rows, etag } = await ctx.services.people.capacityList(ref(ctx), String(input.path.personId));
    return { data: rows, etag };
  },
});

export const peopleCapacityReplace: OperationDef = defineOperation({
  ...base({ area: 'people', read: false, entities: ['people'], actions: ['update'] }),
  name: 'people.capacity.replace',
  summary: 'Replace the availability history',
  description: 'Sugar over `people.update` with `capacity`. Rows `{from?, percent?, note?}`; the server sorts. `from` is unique per person, `percent` is from 0 to 100 with one decimal (0: not available). A stakeholder has no rows (`person.stakeholder_capacity`). `include=loadImpact` adds `meta.loadImpact` (API-183).',
  input: { path: personPath, query: z.strictObject({ include: z.enum(['loadImpact']).optional() }), body: z.strictObject({ capacity: rowsIn, reason: Reason }) },
  output: PersonOut,
  concurrency: 'if_match',
  rest: { method: 'PUT', path: '/people/{personId}/capacity', successStatus: 200 },
  examples: [
    { name: 'replace', request: { path: { personId: PERSON_ID }, body: { capacity: [{ percent: 100 }, { from: '2027-01-04', percent: 80 }] } }, response: { data: personExample, warnings: [], changeSetId: 'chg_01JD5K8Q2M7R4T9W3XAB6C0DEF' } },
    { name: 'percent out of range', status: 422, response: problem('validation', 422, 'Validation failed', 'The request has 1 error.', `/api/v1/people/${PERSON_ID}/capacity`, [{ source: 'body', path: '/capacity/0/percent', code: 'capacity.percent_range', message: 'out of range 0 to 100' }]) },
  ],
  problemStatuses: [404, 409, 422, 428],
  handler: async (ctx, input) => {
    const { data, reason } = withoutReason(input.body);
    return write(await ctx.services.people.capacityReplace(ref(ctx), String(input.path.personId), normRows(data.capacity), ifMatch(ctx), reason, input.query.include as 'loadImpact' | undefined));
  },
});

export const peopleCapacitySet: OperationDef = defineOperation({
  ...base({ area: 'people', read: false, entities: ['people'], actions: ['update'] }),
  name: 'people.capacity.set',
  summary: 'Set the availability from a date',
  description: 'Upserts the row whose `from` is the path value (`start` is null): 200 when a row was updated, 201 when one was added. `expectedVersion` is the person\'s version; absent means the version read in the transaction. Always answers `meta.loadImpact`: the load cells the new availability moved, at most 12 (a longer list is cut and `meta.truncated` names it; API-183, P07-AC-01). Refused for a stakeholder (`person.stakeholder_capacity`).',
  input: { path: capacityPath, body: z.strictObject({ percent: CapacityRow.shape.percent, note: CapacityRow.shape.note.optional(), expectedVersion: z.int().min(1).optional(), reason: Reason }) },
  output: PersonOut,
  concurrency: 'none',
  rest: { method: 'PUT', path: '/people/{personId}/capacity/{from}', successStatus: 200 },
  examples: [{ name: 'set', request: { path: { personId: PERSON_ID, from: '2027-01-04' }, body: { percent: 80 } }, response: { data: personExample, warnings: [], changeSetId: 'chg_01JD5K8Q2M7R4T9W3XAB6C0DEF' } }],
  problemStatuses: [404, 409, 422],
  handler: async (ctx, input) => {
    const body = input.body as { percent: number | null; note?: string | null; expectedVersion?: number; reason?: string };
    const w = await ctx.services.people.capacitySet(ref(ctx), String(input.path.personId), String(input.path.from), { percent: body.percent, note: body.note, expectedVersion: body.expectedVersion }, body.reason);
    return write(w, { status: w.created ? 201 : 200 });
  },
});

export const peopleCapacityDelete: OperationDef = defineOperation({
  ...base({ area: 'people', read: false, entities: ['people'], actions: ['update'] }),
  name: 'people.capacity.delete',
  summary: 'Remove an availability row',
  description: 'Removes the row whose `from` is the path value; 404 when no row has it.',
  input: { path: capacityPath, query: z.strictObject({ reason: Reason }) },
  output: PersonOut,
  concurrency: 'if_match',
  rest: { method: 'DELETE', path: '/people/{personId}/capacity/{from}', successStatus: 200 },
  examples: [{ name: 'removed', request: { path: { personId: PERSON_ID, from: '2027-01-04' } }, response: { data: personExample, warnings: [], changeSetId: 'chg_01JD5K8Q2M7R4T9W3XAB6C0DEF' } }],
  problemStatuses: [404, 409, 428],
  handler: async (ctx, input) => write(await ctx.services.people.capacityDelete(ref(ctx), String(input.path.personId), String(input.path.from), ifMatch(ctx), input.query.reason as string | undefined)),
});

// ---- goals, groups, events -------------------------------------------------------------------------------------

const GOAL_ID = 'gol_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const GROUP_ID = 'grp_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const EVENT_ID = 'evt_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const goalExample = { id: GOAL_ID, ...wireExample, name: 'Reliability', outcome: 'Fewer incidents.', color: '#2a6f97', sortOrder: 0, archived: false };
const groupExample = { id: GROUP_ID, ...wireExample, name: 'Platform', description: null, archived: false };
const eventExample = { id: EVENT_ID, ...wireExample, name: 'Year-end freeze', kind: 'freeze', start: '2026-12-21', finish: '2027-01-01', scope: 'all', projectIds: [], description: null, blocksMilestones: true };

const nameFilters = { archived: { type: 'boolean' as const } };
const goalsList: ListSpec = { sortable: ['sortOrder', 'name'], defaultSort: 'sortOrder,name', filters: nameFilters, textFields: ['name', 'outcome'] };
const groupsList: ListSpec = { sortable: ['name'], defaultSort: 'name', filters: nameFilters, textFields: ['name', 'description'] };
const eventsList: ListSpec = {
  sortable: ['start', 'finish', 'name'],
  defaultSort: 'start',
  filters: { kind: { type: 'string' }, scope: { type: 'string' }, projectId: { type: 'string' }, start: { type: 'plandate' }, finish: { type: 'plandate' } },
  textFields: ['name', 'description'],
};

const idPath = (key: string, id: z.ZodType) => z.strictObject({ [key]: id } as Record<string, z.ZodType>);
const warned = [{ code: 'text.placeholder', severity: 'warning', message: 'The text looks like a placeholder.', params: { text: 'TBD' }, entity: 'goals', entityId: GOAL_ID, path: '/operations/0/data/outcome', operationIndex: 0 }];

interface Simple {
  area: 'goals' | 'groups' | 'events';
  one: string; // singular noun for text
  param: string; // path parameter
  id: z.ZodType;
  view: z.ZodType;
  def: { createSchema: z.ZodObject<z.ZodRawShape>; patchSchema: z.ZodObject<z.ZodRawShape> };
  list: ListSpec;
  example: Record<string, unknown>;
  exampleId: string;
  createBody: Record<string, unknown>;
  patchBody: Record<string, unknown>;
  query?: z.ZodObject<z.ZodRawShape>;
  svc: (ctx: OpContext) => {
    list(c: RefContext, input: { list: NonNullable<OperationInput['list']>; spec: ListSpec; archived?: boolean | undefined; projectId?: string | undefined }): Promise<{ rows: Record<string, unknown>[]; page: import('./types.ts').PageInfo }>;
    get(c: RefContext, id: string): Promise<{ view: Record<string, unknown>; etag: number }>;
    create(c: RefContext, data: Record<string, unknown>, reason?: string): Promise<Written>;
    update(c: RefContext, id: string, patch: Record<string, unknown>, ifMatch: number, reason?: string): Promise<Written>;
    delete(c: RefContext, id: string, ifMatch: number, reason?: string): Promise<Written<{ id: string; deleted: true }>>;
  };
  deleteNote: string;
  duplicate?: { code: string; path: string };
  extras?: { createWarning?: boolean };
}

function simple(s: Simple): OperationDef[] {
  const path = `/${s.area}`;
  const itemPath = `/${s.area}/{${s.param}}`;
  const inst = (id?: string) => `/api/v1${path}${id ? `/${id}` : ''}`;
  const list = defineOperation({
    ...base({ area: s.area, read: true, entities: [] }),
    name: `${s.area}.list`,
    summary: `List ${s.area}`,
    description: `Cursor-paginated list of ${s.area}.`,
    input: {},
    output: z.array(s.view),
    concurrency: 'none',
    rest: { method: 'GET', path, successStatus: 200 },
    list: s.list,
    examples: [{ name: s.area, response: { data: [s.example], page: { limit: 50, nextCursor: null, hasMore: false } } }],
    handler: async (ctx, input) => {
      const filterValue = (field: string) => input.list?.filters.find((f) => f.field === field)?.values[0];
      const out = await s.svc(ctx).list(ref(ctx), { list: input.list as NonNullable<OperationInput['list']>, spec: s.list, archived: filterValue('archived') as boolean | undefined });
      return { data: out.rows, page: out.page };
    },
  });
  const get = defineOperation({
    ...base({ area: s.area, read: true, entities: [] }),
    name: `${s.area}.get`,
    summary: `Read one ${s.one}`,
    description: `One ${s.one} with its version as the \`ETag\`.`,
    input: { path: idPath(s.param, s.id) },
    output: s.view,
    concurrency: 'none',
    rest: { method: 'GET', path: itemPath, successStatus: 200 },
    examples: [{ name: s.one, request: { path: { [s.param]: s.exampleId } }, response: { data: s.example } }],
    problemStatuses: [404],
    handler: async (ctx, input) => {
      const { view, etag } = await s.svc(ctx).get(ref(ctx), String(input.path[s.param]));
      return { data: view, etag };
    },
  });
  const create = defineOperation({
    ...base({ area: s.area, read: false, entities: [s.area], actions: ['create'] }),
    name: `${s.area}.create`,
    summary: `Add a ${s.one}`,
    description: `Creates a ${s.one} through a change set.`,
    input: { body: s.def.createSchema.extend({ reason: Reason }) },
    output: s.view,
    concurrency: 'none',
    rest: { method: 'POST', path, successStatus: 201 },
    examples: [
      { name: 'create', request: { body: s.createBody }, response: { data: s.example, warnings: s.extras?.createWarning ? warned : [], changeSetId: 'chg_01JD5K8Q2M7R4T9W3XAB6C0DEF' } },
      ...(s.duplicate ? [{ name: 'duplicate name', status: 409, response: problem('duplicate', 409, 'Duplicate', 'This name is already used.', inst(), [{ source: 'body', path: s.duplicate.path, code: s.duplicate.code, message: 'This name is already used.' }]) }] : []),
    ],
    problemStatuses: [...(s.duplicate ? [409] : []), 422],
    handler: async (ctx, input) => {
      const { data, reason } = withoutReason(input.body);
      const w = await s.svc(ctx).create(ref(ctx), data, reason);
      return write(w, { location: `/api/v1${path}/${String(w.view.id)}` });
    },
  });
  const update = defineOperation({
    ...base({ area: s.area, read: false, entities: [s.area], actions: ['update'] }),
    name: `${s.area}.update`,
    summary: `Change a ${s.one}`,
    description: `Patches the ${s.one}; the \`If-Match\` header carries its version.`,
    input: { path: idPath(s.param, s.id), body: s.def.patchSchema.extend({ reason: Reason }) },
    output: s.view,
    concurrency: 'if_match',
    rest: { method: 'PATCH', path: itemPath, successStatus: 200 },
    examples: [{ name: 'update', request: { path: { [s.param]: s.exampleId }, body: s.patchBody }, response: { data: { ...s.example, version: 2 }, warnings: [], changeSetId: 'chg_01JD5K8Q2M7R4T9W3XAB6C0DEF' } }],
    problemStatuses: [404, 409, 422, 428],
    handler: async (ctx, input) => {
      const { data, reason } = withoutReason(input.body);
      return write(await s.svc(ctx).update(ref(ctx), String(input.path[s.param]), data, ifMatch(ctx), reason));
    },
  });
  const del = defineOperation({
    ...base({ area: s.area, read: false, entities: [s.area], actions: ['delete'] }),
    name: `${s.area}.delete`,
    summary: `Delete a ${s.one}`,
    description: s.deleteNote,
    input: { path: idPath(s.param, s.id), query: z.strictObject({ reason: Reason }) },
    output: Deleted,
    concurrency: 'if_match',
    rest: { method: 'DELETE', path: itemPath, successStatus: 200 },
    examples: [{ name: 'deleted', request: { path: { [s.param]: s.exampleId } }, response: { data: { id: s.exampleId, deleted: true }, warnings: [], changeSetId: 'chg_01JD5K8Q2M7R4T9W3XAB6C0DEF' } }],
    problemStatuses: [404, ...(s.area === 'events' ? [] : [409]), 428],
    handler: async (ctx, input) => deleted(String(input.path[s.param]), await s.svc(ctx).delete(ref(ctx), String(input.path[s.param]), ifMatch(ctx), input.query.reason as string | undefined)),
  });
  return [list, get, create, update, del];
}

const goalOps = simple({
  area: 'goals', one: 'goal', param: 'goalId', id: GolId, view: GoalView, def: goalsDef as never, list: goalsList, example: goalExample, exampleId: GOAL_ID,
  createBody: { name: 'Reliability', color: '#2a6f97', outcome: 'Fewer incidents.' }, patchBody: { archived: true },
  svc: (ctx) => ctx.services.goals,
  deleteNote: 'A hard delete (the audit record keeps the prior document), refused 409 `in_use` while any project, closed or deleted ones included, lists the goal; archive it instead.',
  duplicate: { code: 'goal.name_duplicate', path: '/name' }, extras: { createWarning: true },
});
const groupOps = simple({
  area: 'groups', one: 'group', param: 'groupId', id: GrpId, view: GroupView, def: groupsDef as never, list: groupsList, example: groupExample, exampleId: GROUP_ID,
  createBody: { name: 'Platform' }, patchBody: { description: 'Shared services' },
  svc: (ctx) => ctx.services.groups,
  deleteNote: 'A hard delete, refused 409 `in_use` while a project has this `groupId`; archive it instead.',
  duplicate: { code: 'group.name_duplicate', path: '/name' },
});
const eventOps = simple({
  area: 'events', one: 'event', param: 'eventId', id: EvtId, view: EventView, def: eventsDef as never, list: eventsList, example: eventExample, exampleId: EVENT_ID,
  createBody: { name: 'Year-end freeze', kind: 'freeze', start: '2026-12-21', finish: '2027-01-01', scope: 'all' }, patchBody: { finish: '2027-01-02' },
  svc: (ctx) => ctx.services.events as never,
  deleteNote: 'A hard delete. A dependency that mirrors the event keeps the event\'s dates as its `window` (when it had none) and loses `eventId`, in the same change set; the side effects are listed in `meta.sideEffects`.',
});

export const [goalsListOp, goalsGet, goalsCreate, goalsUpdate, goalsDelete] = goalOps as [OperationDef, OperationDef, OperationDef, OperationDef, OperationDef];
export const [groupsListOp, groupsGet, groupsCreate, groupsUpdate, groupsDelete] = groupOps as [OperationDef, OperationDef, OperationDef, OperationDef, OperationDef];
export const [eventsListOp, eventsGet, eventsCreate, eventsUpdate, eventsDelete] = eventOps as [OperationDef, OperationDef, OperationDef, OperationDef, OperationDef];

export const goalsReorder: OperationDef = defineOperation({
  ...base({ area: 'goals', read: false, entities: ['goals'], actions: ['update'] }),
  name: 'goals.reorder',
  summary: 'Set the order of goals',
  description: 'Rewrites `sortOrder` so the goals follow `goalIds`, which is a permutation of all goals. No If-Match.',
  input: { body: z.strictObject({ goalIds: z.array(GolId).max(500), reason: Reason }) },
  output: z.array(GoalView),
  concurrency: 'none',
  rest: { method: 'POST', path: '/goals/reorder', successStatus: 200 },
  examples: [{ name: 'reorder', request: { body: { goalIds: [GOAL_ID] } }, response: { data: [goalExample], warnings: [], changeSetId: 'chg_01JD5K8Q2M7R4T9W3XAB6C0DEF' } }],
  problemStatuses: [422],
  handler: async (ctx, input) => {
    const out = await ctx.services.goals.reorder(ref(ctx), input.body.goalIds as string[], input.body.reason as string | undefined);
    return { data: out.rows, changeSetId: out.changeSetId, warnings: out.warnings };
  },
});

// ---- lookup -----------------------------------------------------------------------------------------------------

const PlanDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a plan date (YYYY-MM-DD)').refine(isRealPlanDate, 'not a real calendar day');
const LookupKinds = z.string().regex(new RegExp(`^(${LOOKUP_KINDS.join('|')})(,(${LOOKUP_KINDS.join('|')}))*$`), `comma list of ${LOOKUP_KINDS.join(', ')}`);
const LookupOut = z.strictObject({
  goals: z.array(GoalView).optional(),
  groups: z.array(GroupView).optional(),
  events: z.array(EventView).optional(),
  sizeBands: z.array(SizeBand).optional(),
  loadBands: z.array(z.number()).optional(),
  settings: z.strictObject({ version: z.int(), ...Object.fromEntries(['installationName', 'timezone', 'fiscalYearStartMonth', 'windowMonths', 'hoursPerDay', 'unitDisplay', 'dependencySoonDays', 'staleDaysDefault', 'horizonNotes', 'peopleOrder', 'jiraBaseUrl'].map((key) => [key, settingsFields[key as keyof typeof settingsFields]])) }).optional(),
  enums: z.record(z.string(), z.array(z.string())).optional(),
});

export const lookupReference: OperationDef = defineOperation({
  ...base({ area: 'lookup', read: true, entities: [] }),
  name: 'lookup.reference',
  summary: 'Read the small reference lists',
  description:
    'Goals, groups, calendar windows overlapping `eventsFrom`..`eventsTo` (default today to twelve months on), the size and load bands, the settings and the enum catalogue. `kinds` is a comma list of goals, groups, events, bands, settings, enums (default all); kind `settings` also returns both band lists. Never users or tokens.',
  input: { query: z.strictObject({ kinds: LookupKinds.optional(), eventsFrom: PlanDate.optional(), eventsTo: PlanDate.optional() }) },
  output: LookupOut,
  concurrency: 'none',
  rest: { method: 'GET', path: '/lookup/reference', successStatus: 200 },
  examples: [{ name: 'goals and bands', request: { query: { kinds: 'goals,bands' } }, response: { data: { goals: [goalExample], sizeBands: settingsExample.sizeBands, loadBands: settingsExample.loadBands } } }],
  handler: async (ctx, input) => {
    const q = input.query as { kinds?: string; eventsFrom?: string; eventsTo?: string };
    const kinds = q.kinds ? (q.kinds.split(',') as (typeof LOOKUP_KINDS)[number][]) : undefined;
    return { data: await ctx.services.lookup.reference(ref(ctx), { kinds, eventsFrom: q.eventsFrom, eventsTo: q.eventsTo }) };
  },
});

export const REFERENCE_OPERATIONS: readonly OperationDef[] = [
  settingsGet, settingsUpdate,
  peopleListOp, peopleGet, peopleCreate, peopleUpdate, peopleDelete, peopleRestore, peopleReorder, peopleCapacityList, peopleCapacityReplace, peopleCapacitySet, peopleCapacityDelete,
  goalsListOp, goalsGet, goalsCreate, goalsUpdate, goalsDelete, goalsReorder,
  groupsListOp, groupsGet, groupsCreate, groupsUpdate, groupsDelete,
  eventsListOp, eventsGet, eventsCreate, eventsUpdate, eventsDelete,
  lookupReference,
];
