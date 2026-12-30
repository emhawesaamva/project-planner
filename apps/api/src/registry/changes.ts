// R1-UNDO (Part 12 REL-026, a cut of P6a and P9a; owner rulings Z2, Z3): `changes.list|get|feed` (API-142, API-144) and
// `changes.undo|redo` (API-143). `changes.preview|apply` stay with P3 (registry/projects.ts). The handlers shape input and
// output; the services decide. MCP bindings arrive with P12 (`mcp: null`). Role, scope and group are recorded and unused
// in Releases 1-3 (REL-118).
import { z } from 'zod';
import { Channel, ChsId, Lifecycle, PlanDate } from '@pp/schema';
import { defineOperation } from './types.ts';
import type { OpContext, OperationDef, OperationInput } from './types.ts';
import type { ListSpec } from '../http/list.ts';
import { validationError } from '../problem/problem.ts';
import type { ProblemError } from '../problem/problem.ts';
import type { ChangeContext, ChangeSetResult } from '../services/changes/change-set.ts';
import type { ChangesReadContext } from '../services/changes/read.ts';
import { PRODUCTION_ENTITIES } from '../entities/index.ts';
import { Bool, NOW, base, problem } from './reference.ts';

const changeCtx = (ctx: OpContext): ChangeContext => ({
  access: ctx.access, actor: ctx.actor, channel: ctx.channel, requestId: ctx.requestId, today: ctx.today, ...(ctx.session ? { session: ctx.session } : {}),
});
const readCtx = (ctx: OpContext): ChangesReadContext => ({ access: ctx.access, actor: ctx.actor, audience: ctx.audience });

const CHANGE_SET_ID = 'chs_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const UNDO_ID = 'chs_01JD5K8Q2M7R4T9W3XAB6C0DEG';
const PROJECT_ID = 'prj_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const MILESTONE_ID = 'mil_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const ACTOR = { userId: 'usr_owner', tokenId: null, name: 'Owner' };
const Audience = z.enum(['internal', 'presentation']).optional();
const ChangesPath = z.strictObject({ changeSetId: ChsId });
const AuditAction = z.enum(['create', 'update', 'delete', 'restore']);

const Actor = z.strictObject({ userId: z.string(), tokenId: z.string().nullable(), name: z.string() });
const ChangedEntity = z.strictObject({ entityType: z.string(), entityId: z.string(), projectId: z.string().nullable(), action: AuditAction, versionBefore: z.int().nullable(), versionAfter: z.int().nullable() });
/** R3-UNDO: with `expand=labels`, what the record is called, its project and the changed paths; the undo history screen says with them what a change was. */
const LabelledEntity = ChangedEntity.extend({
  label: z.string().nullable().optional(), labelBefore: z.string().nullable().optional(), projectKey: z.string().nullable().optional(), projectTitle: z.string().nullable().optional(), changedPaths: z.array(z.string()).optional(),
  // OWN-D178: an update of a project that changed them; no other value is on the wire
  lifecycle: z.strictObject({ before: Lifecycle, after: Lifecycle }).optional(), archived: z.strictObject({ before: z.boolean(), after: z.boolean() }).optional(),
});
/** API-142 `ChangeSetView`: the stored change set; `seq` is never exposed. */
const ChangeSetView = z.strictObject({
  id: ChsId, at: z.string(), actor: Actor, channel: Channel, requestId: z.string(), reason: z.string().nullable(), proposalId: z.string().nullable(), idMap: z.record(z.string(), z.string()),
  entities: z.array(LabelledEntity), undoes: ChsId.nullable(), undoneBy: ChsId.nullable(), redoes: ChsId.nullable(), redoneBy: ChsId.nullable(), summary: z.string(),
  operations: z.array(z.record(z.string(), z.unknown())).optional(), audit: z.array(z.record(z.string(), z.unknown())).optional(),
});
const ExternalRefOut = z.strictObject({ system: z.string(), key: z.string(), url: z.string().nullable(), note: z.string().nullable() });
const FeedItem = z.strictObject({
  changeSetId: ChsId, at: z.string(),
  actor: z.strictObject({ userId: z.string(), tokenId: z.string().optional(), name: z.string() }),
  channel: Channel, reason: z.string().optional(), proposalId: z.string().optional(), undoes: ChsId.optional(), redoes: ChsId.optional(),
  entities: z.array(z.strictObject({
    entityType: z.string(), entityId: z.string(), projectId: z.string().optional(), projectKey: z.string().optional(), action: AuditAction, version: z.int().nullable(), label: z.string(),
    changedPaths: z.array(z.string()), externalRefs: z.array(ExternalRefOut), diff: z.array(z.strictObject({ path: z.string(), before: z.unknown(), after: z.unknown() })).optional(),
  })),
});
const SideEffect = z.strictObject({ entity: z.string(), id: z.string(), field: z.string(), before: z.unknown(), after: z.unknown() });
const ChangeResultRow = z.strictObject({ index: z.int().min(0), op: z.enum(['create', 'update', 'delete']), entity: z.string(), id: z.string(), tempId: z.string().optional(), versionBefore: z.int().nullable(), versionAfter: z.int().nullable() });
/** API-142 `ChangeSetResult` as undo and redo return it (`undoes` or `redoes` names the original). */
export const ReversalResult = z.strictObject({
  changeSetId: z.string().nullable(), seq: z.int().nullable(), at: z.string().nullable(), entities: z.array(ChangedEntity), results: z.array(ChangeResultRow), idMap: z.record(z.string(), z.string()),
  sideEffects: z.array(SideEffect), undoable: z.boolean(), undoes: ChsId.optional(), redoes: ChsId.optional(),
});

const changeSetExample = {
  id: CHANGE_SET_ID, at: NOW, actor: ACTOR, channel: 'api', requestId: 'req_01JD5K8Q2M7R4T9W3XAB6C0DEF', reason: 'Slip the first milestone.', proposalId: null, idMap: {},
  entities: [{ entityType: 'milestones', entityId: MILESTONE_ID, projectId: PROJECT_ID, action: 'update', versionBefore: 1, versionAfter: 2 }], undoes: null, undoneBy: null, redoes: null, redoneBy: null, summary: '1 updated',
};
const feedItemExample = {
  changeSetId: CHANGE_SET_ID, at: NOW, actor: { userId: 'usr_owner', name: 'Owner' }, channel: 'api', reason: 'Slip the first milestone.',
  entities: [{ entityType: 'milestones', entityId: MILESTONE_ID, projectId: PROJECT_ID, projectKey: 'alpha-upgrade', action: 'update', version: 2, label: 'Test environment upgraded', changedPaths: ['/date'], externalRefs: [{ system: 'jira', key: 'ALPHA-110', url: null, note: null }] }],
};
const reversalExample = (kind: 'undoes' | 'redoes') => ({
  changeSetId: UNDO_ID, seq: 13, at: NOW, entities: [{ entityType: 'milestones', entityId: MILESTONE_ID, projectId: PROJECT_ID, action: 'update', versionBefore: 2, versionAfter: 3 }], results: [], idMap: {}, sideEffects: [], undoable: kind === 'redoes', [kind]: CHANGE_SET_ID,
});

const changesListSpec: ListSpec = {
  sortable: ['at'],
  defaultSort: '-at',
  dateFields: ['at'],
  expandable: ['labels'],
  filters: {
    actorId: { type: 'string' }, tokenId: { type: 'string' }, channel: { type: 'string', values: Channel.options }, projectId: { type: 'string' }, proposalId: { type: 'string' },
    undoable: { type: 'boolean' }, at: { type: 'date' },
  },
};

export const changesList: OperationDef = defineOperation({
  ...base({ area: 'changes', read: true, group: 'G04', entities: [] }),
  name: 'changes.list',
  audience: 'redacts',
  summary: 'List change sets',
  description:
    'Change sets newest first (`sort=-at`; `at` is the only sort key), in the order they were committed: of two writes that overlapped, or of one instant, the one committed later comes first. Filters `actorId`, `tokenId`, `channel`, `projectId` (an id), `proposalId`, `at` (with `.gte` and `.lte`) and `undoable=true`, which keeps the change sets `changes.undo` may still consider: not undone, not an undo, not a migration run (version and reference blockers are checked by the undo itself). `expand=labels` adds to each of the `entities` its `label` (the name after the change, before it for a delete; an allocation is named for the person it had in that change; null when it is not known), `labelBefore` (only when the change moved an allocation from one person to another: who had it before), `projectKey`, `projectTitle` and `changedPaths` (JSON pointers; empty for a create or a delete); an update of a project that changed its lifecycle or archived it also has `lifecycle` or `archived` with the value `before` and `after` (absent when the audit does not hold them). Never part of the presentation audience (403).',
  input: { query: z.strictObject({ audience: Audience }) },
  output: z.array(ChangeSetView),
  concurrency: 'none',
  rest: { method: 'GET', path: '/changes', successStatus: 200 },
  list: changesListSpec,
  examples: [{ name: 'recent', response: { data: [changeSetExample], page: { limit: 50, nextCursor: null, hasMore: false } } }],
  problemStatuses: [403, 422],
  handler: async (ctx, input) => {
    const out = await ctx.services.changeLog.list(readCtx(ctx), { list: input.list as NonNullable<OperationInput['list']>, spec: changesListSpec });
    return { data: out.rows, page: out.page };
  },
});

const parseExpand = (value: unknown): string[] => {
  const names = typeof value === 'string' ? value.split(',').map((part) => part.trim()).filter(Boolean) : [];
  const unknown = names.filter((name) => name !== 'operations' && name !== 'audit' && name !== 'labels');
  if (unknown.length > 0) throw validationError(unknown.map((name) => ({ source: 'query' as const, path: 'expand', code: 'invalid_value', message: `Cannot expand ${name}.` })));
  return names;
};

export const changesGet: OperationDef = defineOperation({
  ...base({ area: 'changes', read: true, group: 'G04', entities: [] }),
  name: 'changes.get',
  audience: 'redacts',
  summary: 'Read one change set',
  description: 'The change set with the documents it wrote (`entities`, cascades included), its reason and its links to an undo or redo. `expand=operations` adds the stored operations, `expand=audit` the audit records of the change set, `expand=labels` the names, the changed paths and, for a project, the lifecycle and archived value before and after, as in `changes.list`. Never part of the presentation audience (403).',
  input: { path: ChangesPath, query: z.strictObject({ expand: z.string().optional(), audience: Audience }) },
  output: ChangeSetView,
  concurrency: 'none',
  rest: { method: 'GET', path: '/changes/{changeSetId}', successStatus: 200 },
  examples: [
    { name: 'change set', request: { path: { changeSetId: CHANGE_SET_ID } }, response: { data: changeSetExample } },
    { name: 'unknown', status: 404, response: problem('not_found', 404, 'Not found', 'No such resource.', `/api/v1/changes/${CHANGE_SET_ID}`) },
  ],
  problemStatuses: [403, 404, 422],
  handler: async (ctx, input) => ({ data: await ctx.services.changeLog.get(readCtx(ctx), String(input.path.changeSetId), { expand: parseExpand(input.query.expand) }) }),
});

const csv = (value: unknown): string[] => (typeof value === 'string' ? value.split(',').map((part) => part.trim()).filter(Boolean) : []);

export const changesFeed: OperationDef = defineOperation({
  ...base({ area: 'changes', read: true, group: 'G04', entities: [] }),
  name: 'changes.feed',
  audience: 'redacts',
  summary: 'Read the change feed',
  description:
    'Change sets in ascending commit order, for a consumer that must see every one (API-144). `after` is a feed cursor or the literal `start` or `latest`; `since` (a plan date) is used only when `after` is absent; with neither the call behaves as `after=latest` and returns no items. `page.nextCursor` is never null: persist it after each page; `hasMore` says whether to call again at once. Delivery is at-least-once: de-duplicate by `(changeSetId, entityId)`. `projectId` and `entityType` are lists, `externalSystem` keeps entities that carry a reference of that system, `includeOwn=false` (the default) omits the change sets of the caller\'s own channel (simple access mode: `ui` for a session, `api` for a bearer token, `mcp` for the hub). `detail` is `fields` (changed paths), `diff` (values over 200 characters shortened) or `none`. Filters drop entities and items but the cursor advances past them. Never part of the presentation audience (403).',
  input: {
    query: z.strictObject({
      after: z.string().max(200).optional(), since: PlanDate.optional(), limit: z.string().regex(/^-?\d+$/).optional(), projectId: z.string().max(2000).optional(), entityType: z.string().max(500).optional(),
      externalSystem: z.string().max(40).optional(), includeOwn: Bool.optional(), detail: z.enum(['fields', 'diff', 'none']).optional(), audience: Audience,
    }),
  },
  output: z.array(FeedItem),
  concurrency: 'none',
  rest: { method: 'GET', path: '/changes/feed', successStatus: 200 },
  examples: [
    { name: 'since a cursor', request: { query: { after: 'eyJrIjoiZmVlZCIsInNlcSI6NDEyLCJ2IjoxfQ' } }, response: { data: [feedItemExample], page: { limit: 50, nextCursor: 'eyJrIjoiZmVlZCIsInNlcSI6NDEzLCJ2IjoxfQ', hasMore: false } } },
    { name: 'bad cursor', status: 422, response: problem('invalid_cursor', 422, 'Invalid cursor', 'The cursor is malformed.', '/api/v1/changes/feed', [{ source: 'query', path: 'after', code: 'invalid_cursor', message: 'The cursor is not valid for this request.' }]) },
  ],
  problemStatuses: [403, 422],
  handler: async (ctx, input) => {
    const errors: ProblemError[] = [];
    let limit = 50;
    if (typeof input.query.limit === 'string') {
      const value = Number(input.query.limit);
      if (value < 1) errors.push({ source: 'query', path: 'limit', code: 'too_small', message: 'limit must be at least 1.', params: { minimum: 1, origin: 'number' } });
      else if (value > 200) errors.push({ source: 'query', path: 'limit', code: 'too_big', message: 'limit must be at most 200.', params: { maximum: 200, origin: 'number' } });
      else limit = value;
    }
    const projectId = csv(input.query.projectId);
    const entityType = csv(input.query.entityType);
    for (const name of entityType) if (!PRODUCTION_ENTITIES.get(name)) errors.push({ source: 'query', path: 'entityType', code: 'invalid_value', message: `"${name}" is not an entity.` });
    if (errors.length > 0) throw validationError(errors);
    const out = await ctx.services.changeLog.feed(readCtx(ctx), {
      after: input.query.after as string | undefined, since: input.query.since as string | undefined, limit, projectId, entityType,
      externalSystem: input.query.externalSystem as string | undefined, includeOwn: input.query.includeOwn === 'true', detail: (input.query.detail as 'fields' | 'diff' | 'none' | undefined) ?? 'fields',
    });
    return { data: out.items, page: out.page };
  },
});

const reversalBase = base({ area: 'changes', read: false, group: 'G09', entities: PRODUCTION_ENTITIES.names(), actions: ['create', 'update', 'delete', 'restore'] });
const reversalBody = z.strictObject({ reason: z.string().min(1).max(500).optional() });
const reversalOutput = (result: ChangeSetResult, kind: 'undoes' | 'redoes') => {
  const { warnings, records: _records, at, undoes, redoes, ...rest } = result;
  void _records;
  return { data: { ...rest, at: at ? at.toISOString() : null, undoable: kind === 'redoes', ...(undoes ? { undoes } : {}), ...(redoes ? { redoes } : {}) }, warnings, changeSetId: result.changeSetId };
};

export const changesUndo: OperationDef = defineOperation({
  ...reversalBase,
  name: 'changes.undo',
  summary: 'Undo a change set',
  description:
    'Reverses a change set as a new change set (`undoes` names the original) when no later change stands on a field it wrote, no document outside it refers to one the undo would delete, no project it touches is deleted (restore the project first; undoing the delete of a project is the exception), the original is not itself an undo, not already undone and not a migration run. A document it touched may have changed since: a later change of other fields stays as it is, and only the fields this change set wrote get their previous values back, on top of the record as it is now. A later change of the same field must have come to nothing first (undone, or redone and undone again), so changes of one field are undone newest first; any later change of a record stands in the way when the undo would take that record away. It is also refused when the older value would break a rule beside the newer ones (a done milestone would lose its date). A milestone or project whose number only made room for another milestone does not count (OWN-D164). Otherwise 409 `undo_blocked` with `blockers` or a `reason` (`already_undone`, `is_undo`, `migration_channel`). Created children are deleted, a created project or person is soft-deleted, deleted children come back with their ids, a soft-deleted project is restored exactly as it was (its old position in the ranking, then renumbered 1..n), an update gets its previous values back; a milestone comes back at its number and the others make room, so numbers stay 1 to N (OWN-D85). A token must send a `reason` of 5 to 500 characters; a session may leave it out. No preview and no dry run. Send an `Idempotency-Key`.',
  input: { path: ChangesPath, body: reversalBody },
  output: ReversalResult,
  concurrency: 'none',
  rest: { method: 'POST', path: '/changes/{changeSetId}/undo', successStatus: 201 },
  examples: [
    { name: 'undo', request: { path: { changeSetId: CHANGE_SET_ID }, body: { reason: 'The slip was a mistake.' } }, response: { data: reversalExample('undoes'), warnings: [], changeSetId: UNDO_ID } },
    { name: 'blocked', status: 409, response: { ...problem('undo_blocked', 409, 'Change set cannot be undone', 'A document changed after this change set.', `/api/v1/changes/${CHANGE_SET_ID}/undo`), blockers: [{ entityType: 'milestones', entityId: MILESTONE_ID, producedVersion: 2, currentVersion: 3 }] } },
    { name: 'reason missing', status: 422, response: problem('reason_required', 422, 'Reason required', 'A token must state a reason of 5 to 500 characters.', `/api/v1/changes/${CHANGE_SET_ID}/undo`, [{ source: 'body', path: '/reason', code: 'reason_required', message: 'A reason of 5 to 500 characters is required.' }]) },
  ],
  problemStatuses: [403, 404, 409, 422],
  handler: async (ctx, input) => reversalOutput(await ctx.services.undo.undo(changeCtx(ctx), String(input.path.changeSetId), { reason: input.body.reason as string | undefined }), 'undoes'),
});

export const changesRedo: OperationDef = defineOperation({
  ...reversalBase,
  name: 'changes.redo',
  summary: 'Redo an undone change set',
  description:
    'Re-submits the stored operations of an undone change set as a new change set (`redoes` names the original) when the original has an undo and no redo, no other change stands on a field the undo wrote or the redo would write and no project it touches is deleted. A touched document may have changed since in other fields, which stay as they are; a later change of the same field must have come to nothing (for an undone one: redone), so changes of one field are redone oldest first (OWN-D164). Each `expectedVersion` becomes the current version, a project or a person whose add was undone comes out of the trash with the id, key and name it had, other created records get fresh ids, and an operation that names a record an earlier redo made again is repeated on that one; `"@tempId"` references resolve afresh. Otherwise 409 `redo_blocked`. A token must send a `reason` of 5 to 500 characters. The redo is an ordinary change set and can be undone. Send an `Idempotency-Key`.',
  input: { path: ChangesPath, body: reversalBody },
  output: ReversalResult,
  concurrency: 'none',
  rest: { method: 'POST', path: '/changes/{changeSetId}/redo', successStatus: 201 },
  examples: [
    { name: 'redo', request: { path: { changeSetId: CHANGE_SET_ID }, body: { reason: 'The slip stands after all.' } }, response: { data: reversalExample('redoes'), warnings: [], changeSetId: UNDO_ID } },
    { name: 'blocked', status: 409, response: { ...problem('redo_blocked', 409, 'Change set cannot be redone', 'Only an undone change set can be redone.', `/api/v1/changes/${CHANGE_SET_ID}/redo`), reason: 'not_undone' } },
  ],
  problemStatuses: [403, 404, 409, 422],
  handler: async (ctx, input) => reversalOutput(await ctx.services.undo.redo(changeCtx(ctx), String(input.path.changeSetId), { reason: input.body.reason as string | undefined }), 'redoes'),
});

export const CHANGE_OPERATIONS: readonly OperationDef[] = [changesList, changesFeed, changesGet, changesUndo, changesRedo];
