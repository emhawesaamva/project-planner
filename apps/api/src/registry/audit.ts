// P10a (Part 12 REL-027, owner ruling Z8): `audit.query|get` (API-073, DM-852, DM-853, SEC-115). REST only, for diagnosis: no
// screen and no MCP tool (`mcp: null` stays for good). Append-only: no write operation exists. Role, scope and group are
// recorded and unused in Releases 1-3 (REL-118); the visibility rule lives in the audit repository.
import { z } from 'zod';
import { AudId, Channel, ChsId } from '@pp/schema';
import { defineOperation } from './types.ts';
import type { OperationDef, OperationInput } from './types.ts';
import type { ListSpec } from '../http/list.ts';
import type { ChangesReadContext } from '../services/changes/read.ts';
import { NOW, base, problem } from './reference.ts';
import type { OpContext } from './types.ts';

const readCtx = (ctx: OpContext): ChangesReadContext => ({ access: ctx.access, actor: ctx.actor, audience: ctx.audience });

const AUDIT_ID = 'aud_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const CHANGE_SET_ID = 'chs_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const PROJECT_ID = 'prj_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const MILESTONE_ID = 'mil_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const Audience = z.enum(['internal', 'presentation']).optional();
const Action = z.enum(['create', 'update', 'delete', 'restore']);

/** API-073: the stored audit record as the wire shows it (`_id` is `id`, `at` an ISO timestamp); field values follow SEC-136. */
const AuditRecordView = z.strictObject({
  id: AudId,
  at: z.string(),
  actor: z.strictObject({ userId: z.string(), tokenId: z.string().nullable(), name: z.string() }),
  channel: Channel,
  requestId: z.string(),
  tool: z.string().nullable(),
  changeSetId: ChsId.nullable(),
  entityType: z.string(),
  entityId: z.string(),
  projectId: z.string().nullable(),
  action: Action,
  diff: z.array(z.strictObject({ path: z.string(), before: z.unknown(), after: z.unknown() })),
  detail: z.record(z.string(), z.unknown()).nullable(),
  reason: z.string().nullable(),
  proposalId: z.string().nullable(),
  cascade: z.boolean(),
  versionAfter: z.int().nullable(),
});

const recordExample = {
  id: AUDIT_ID, at: NOW, actor: { userId: 'usr_owner', tokenId: null, name: 'API token' }, channel: 'api', requestId: 'req_01JD5K8Q2M7R4T9W3XAB6C0DEF', tool: null, changeSetId: CHANGE_SET_ID,
  entityType: 'milestones', entityId: MILESTONE_ID, projectId: PROJECT_ID, action: 'update', diff: [{ path: '/date', before: '2027-02-17', after: '2027-02-24' }], detail: null,
  reason: 'Slip the first milestone.', proposalId: null, cascade: false, versionAfter: 2,
};

const auditListSpec: ListSpec = {
  sortable: ['at'],
  defaultSort: '-at',
  dateFields: ['at'],
  filters: {
    entityType: { type: 'string' }, entityId: { type: 'string' }, projectId: { type: 'string' }, actorId: { type: 'string' }, tokenId: { type: 'string' },
    channel: { type: 'string', values: Channel.options }, excludeChannel: { type: 'string', values: Channel.options }, action: { type: 'string', values: Action.options },
    changeSetId: { type: 'string' }, requestId: { type: 'string' }, proposalId: { type: 'string' }, hasReason: { type: 'boolean' }, includeCascade: { type: 'boolean' }, at: { type: 'date' },
  },
};

const auditBase = base({ area: 'audit', read: true, group: 'G04', entities: [] });

export const auditQuery: OperationDef = defineOperation({
  ...auditBase,
  name: 'audit.query',
  audience: 'redacts',
  summary: 'Query the audit trail (diagnosis)',
  description:
    'Audit records newest first (`sort=-at`; `at` is the only sort key), for diagnosis over REST only: there is no screen and no MCP tool, and no operation writes, updates or deletes a record. Filters `entityType`, `entityId`, `projectId`, `actorId` (`me` is the caller), `tokenId`, `channel`, `excludeChannel`, `action`, `changeSetId`, `requestId`, `proposalId`, `hasReason` (`true`: a reason was given), `includeCascade` (default true; `false` drops the records written as side effects of another change) and `at` (with `.gte` and `.lte`). A record is visible only when its project is visible to the caller; records with no project (users, tokens, settings, sign-in) are for the owner only. With `compact=true` every string inside a `before` or `after` value longer than 200 characters is shortened. Never part of the presentation audience (403) and never read by the viewer role (403).',
  input: { query: z.strictObject({ audience: Audience }) },
  output: z.array(AuditRecordView),
  concurrency: 'none',
  rest: { method: 'GET', path: '/audit', successStatus: 200 },
  list: auditListSpec,
  examples: [{ name: 'recent', response: { data: [recordExample], page: { limit: 50, nextCursor: null, hasMore: false } } }],
  problemStatuses: [403, 422],
  handler: async (ctx, input) => {
    const out = await ctx.services.auditLog.query(readCtx(ctx), { list: input.list as NonNullable<OperationInput['list']>, spec: auditListSpec });
    return { data: out.rows, page: out.page };
  },
});

export const auditGet: OperationDef = defineOperation({
  ...auditBase,
  name: 'audit.get',
  audience: 'redacts',
  summary: 'Read one audit record (diagnosis)',
  description: 'One audit record by id. A record the caller may not see is 404, as if it did not exist. REST only. Never part of the presentation audience (403).',
  input: { path: z.strictObject({ auditId: AudId }), query: z.strictObject({ audience: Audience }) },
  output: AuditRecordView,
  concurrency: 'none',
  rest: { method: 'GET', path: '/audit/{auditId}', successStatus: 200 },
  examples: [
    { name: 'record', request: { path: { auditId: AUDIT_ID } }, response: { data: recordExample } },
    { name: 'unknown', status: 404, response: problem('not_found', 404, 'Not found', 'No such resource.', `/api/v1/audit/${AUDIT_ID}`) },
  ],
  problemStatuses: [403, 404, 422],
  handler: async (ctx, input) => ({ data: await ctx.services.auditLog.get(readCtx(ctx), String(input.path.auditId)) }),
});

export const AUDIT_OPERATIONS: readonly OperationDef[] = [auditQuery, auditGet];
