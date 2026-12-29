// Test-only registry entries: operations that exist only so the platform's contracts (headers, problems, concurrency,
// idempotency, list grammar, change sets) can be exercised before any plan entity exists. They are passed to
// `buildApp({ operations })` by tests and are never part of the production registry or of the OpenAPI document.
import { z } from 'zod';
import { idPattern } from '@pp/schema';
import type { OpContext } from '../../src/registry/types.ts';
import type { StoredDoc } from '../../src/services/changes/entity-def.ts';
import { defineOperation } from '../../src/registry/types.ts';
import type { ListSpec, ParsedList } from '../../src/http/list.ts';
import { runList } from '../../src/services/list-query.ts';
import { DomainError } from '../../src/problem/problem.ts';
import type { OperationDef } from '../../src/registry/types.ts';

const base = {
  area: 'system' as const,
  mcp: null,
  authz: { minRole: 'viewer' as const, scopes: ['read' as const], group: 'G03' as const, restricted: 'n/a' as const },
  planWrite: false,
  concurrency: 'none' as const,
  idempotency: 'natural' as const,
  audit: 'none' as const,
  rateLimit: 'read' as const,
  audience: 'n/a' as const,
  asOf: false,
  since: '1.0',
  outputKind: 'json' as const,
};

export const testEcho = defineOperation({
  ...base,
  name: 'system.testEcho',
  summary: 'Echo a validated body (test only)',
  description: 'Returns the body it was given after strict validation. Registered only in tests.',
  input: {
    query: z.strictObject({ flag: z.enum(['true', 'false']).optional() }),
    body: z.strictObject({ message: z.string().min(3).max(20), count: z.int().min(1).max(5).optional(), nested: z.strictObject({ a: z.int() }).optional(), url: z.url().optional() }),
  },
  output: z.strictObject({ message: z.string() }),
  rest: { method: 'POST', path: '/test/echo', successStatus: 200 },
  mutating: false,
  examples: [{ name: 'echo', request: { body: { message: 'hello' } }, response: { data: { message: 'hello' } } }],
  handler: async (_ctx, input) => ({ data: { message: String(input.body.message) } }),
});

export const testFail = defineOperation({
  ...base,
  name: 'system.testFail',
  summary: 'Throw an unexpected error (test only)',
  description: 'Always fails with an unexpected error, to prove a 5xx leaks nothing. Registered only in tests.',
  input: {},
  output: z.strictObject({}),
  rest: { method: 'GET', path: '/test/fail', successStatus: 200 },
  mutating: false,
  examples: [{ name: 'never', response: { data: {} } }],
  handler: async () => {
    throw new Error('boom: /etc/secret-path driver connection detail, collection auditLog');
  },
});

const changeContext = (ctx: OpContext) => ({ access: ctx.access, actor: ctx.actor, channel: ctx.channel, requestId: ctx.requestId, ...(ctx.session ? { session: ctx.session } : {}) });

/** POST /test/changes: the change-set core behind an operation, for the API-level checks of AC-10. */
export const testChangeApply = defineOperation({
  ...base,
  name: 'system.testChangeApply',
  summary: 'Apply a change set to the test entity (test only)',
  description: 'Submits ordered operations to the change-set core. Registered only in tests.',
  input: { body: z.strictObject({ operations: z.array(z.unknown()).min(1).max(500), reason: z.string().max(1000).optional() }) },
  output: z.strictObject({ entities: z.array(z.strictObject({ entityType: z.string(), entityId: z.string(), projectId: z.string().nullable(), action: z.enum(['create', 'update', 'delete']), versionBefore: z.int().nullable(), versionAfter: z.int().nullable() })) }),
  rest: { method: 'POST', path: '/test/changes', successStatus: 200 },
  authz: { minRole: 'planner', scopes: ['plan:write'], group: 'G05', restricted: 'n/a' },
  mutating: true,
  planWrite: true,
  audit: { entities: ['testItems'], actions: ['create', 'update', 'delete'] },
  examples: [{ name: 'create one', request: { body: { operations: [{ op: 'create', entity: 'testItems', data: { title: 'x' } }] } }, response: { data: { entities: [] }, warnings: [], changeSetId: null } }],
  handler: async (ctx, input) => {
    const result = await ctx.services.changes.apply(changeContext(ctx), input.body);
    return { data: { entities: result.entities }, changeSetId: result.changeSetId, warnings: result.warnings };
  },
});

// ---- test items: the single-resource sugar over the change-set core (DM-808) -------------------------------------------

const ItemId = z.string().regex(idPattern('gol'));
const ItemView = z.strictObject({
  id: ItemId,
  version: z.int().min(1),
  title: z.string(),
  count: z.int().optional(),
  note: z.string().nullable().optional(),
  tags: z.array(z.string()).optional(),
  nextChildNumber: z.int().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
const ItemFields = { title: z.string().min(1).max(50), count: z.int().min(0).max(100), note: z.string().max(100).nullable(), tags: z.array(z.string().max(20)).max(5) };

function viewOf(doc: StoredDoc): z.infer<typeof ItemView> {
  const { _id, apiSecret: _secret, ...rest } = doc as StoredDoc & { apiSecret?: string };
  void _secret;
  const view = { ...rest, id: _id, createdAt: (doc.createdAt as Date).toISOString(), updatedAt: (doc.updatedAt as Date).toISOString() } as Record<string, unknown>;
  for (const key of ['createdBy', 'updatedBy', 'projectId']) delete view[key];
  return view as z.infer<typeof ItemView>;
}

async function readItem(ctx: OpContext, id: string): Promise<StoredDoc | null> {
  return (await ctx.services.db.collection('testItems').findOne({ _id: id as never }, ctx.session ? { session: ctx.session } : {})) as StoredDoc | null;
}


export const testItemGet = defineOperation({
  ...base,
  name: 'system.testItemGet',
  summary: 'Read a test item (test only)',
  description: 'Returns one test item with its ETag. Registered only in tests.',
  input: { path: z.strictObject({ itemId: ItemId }) },
  output: ItemView,
  rest: { method: 'GET', path: '/test/items/{itemId}', successStatus: 200 },
  mutating: false,
  problemStatuses: [404],
  examples: [{ name: 'item', response: { data: { id: 'gol_01JD5K8Q2M7R4T9W3XAB6C0DEF', version: 1, title: 'x', createdAt: '2026-12-04T15:04:05.123Z', updatedAt: '2026-12-04T15:04:05.123Z' } } }],
  handler: async (ctx, input) => {
    const doc = await readItem(ctx, String(input.path.itemId));
    if (!doc) throw new DomainError('not_found', { detail: 'No such resource.' });
    return { data: viewOf(doc), etag: doc.version };
  },
});

export const testItemCreate = defineOperation({
  ...base,
  name: 'system.testItemCreate',
  summary: 'Create a test item (test only)',
  description: 'Creates a test item through the change-set core. Registered only in tests.',
  input: { body: z.strictObject({ title: ItemFields.title, count: ItemFields.count.optional(), note: ItemFields.note.optional(), tags: ItemFields.tags.optional(), apiSecret: z.string().max(100).optional(), reason: z.string().max(1000).optional() }) },
  output: ItemView,
  rest: { method: 'POST', path: '/test/items', successStatus: 201 },
  authz: { minRole: 'planner', scopes: ['plan:write'], group: 'G05', restricted: 'n/a' },
  mutating: true,
  planWrite: true,
  idempotency: 'key',
  audit: { entities: ['testItems'], actions: ['create'] },
  examples: [{ name: 'created', request: { body: { title: 'x' } }, response: { data: { id: 'gol_01JD5K8Q2M7R4T9W3XAB6C0DEF', version: 1, title: 'x', createdAt: '2026-12-04T15:04:05.123Z', updatedAt: '2026-12-04T15:04:05.123Z' }, warnings: [], changeSetId: 'chs_01JD5K8Q2M7R4T9W3XAB6C0DEF' } }],
  handler: async (ctx, input) => {
    // `reason` is the change set's, never an entity field (API-177).
    const { reason, ...data } = input.body as { reason?: string };
    const result = await ctx.services.changes.apply(changeContext(ctx), { operations: [{ op: 'create', entity: 'testItems', data }], ...(reason !== undefined ? { reason } : {}) });
    const id = result.entities[0]?.entityId as string;
    const doc = (await readItem(ctx, id)) as StoredDoc;
    return { data: viewOf(doc), etag: doc.version, location: `/api/v1/test/items/${id}`, changeSetId: result.changeSetId, warnings: result.warnings };
  },
});

export const testItemPatch = defineOperation({
  ...base,
  name: 'system.testItemPatch',
  summary: 'Update a test item (test only)',
  description: 'A one-operation change set: If-Match becomes expectedVersion (DM-808). Registered only in tests.',
  input: { path: z.strictObject({ itemId: ItemId }), body: z.strictObject({ title: ItemFields.title.optional(), count: ItemFields.count.optional(), note: ItemFields.note.optional(), tags: ItemFields.tags.optional() }) },
  output: ItemView,
  rest: { method: 'PATCH', path: '/test/items/{itemId}', successStatus: 200 },
  authz: { minRole: 'planner', scopes: ['plan:write'], group: 'G05', restricted: 'n/a' },
  mutating: true,
  planWrite: true,
  concurrency: 'if_match',
  idempotency: 'key',
  problemStatuses: [404],
  audit: { entities: ['testItems'], actions: ['update'] },
  examples: [
    { name: 'updated', request: { path: { itemId: 'gol_01JD5K8Q2M7R4T9W3XAB6C0DEF' }, body: { title: 'y' } }, response: { data: { id: 'gol_01JD5K8Q2M7R4T9W3XAB6C0DEF', version: 2, title: 'y', createdAt: '2026-12-04T15:04:05.123Z', updatedAt: '2026-12-04T15:04:05.123Z' }, warnings: [], changeSetId: 'chs_01JD5K8Q2M7R4T9W3XAB6C0DEF' } },
  ],
  handler: async (ctx, input) => {
    const id = String(input.path.itemId);
    const result = await ctx.services.changes.apply(changeContext(ctx), {
      operations: [{ op: 'update', entity: 'testItems', id, ...(ctx.ifMatch !== undefined ? { expectedVersion: ctx.ifMatch } : {}), data: input.body }],
    });
    const doc = (await readItem(ctx, id)) as StoredDoc;
    return { data: viewOf(doc), etag: doc.version, changeSetId: result.changeSetId, warnings: result.warnings };
  },
});

export const testChildCreate = defineOperation({
  ...base,
  name: 'system.testChildCreate',
  summary: 'Create a child of a test item (test only)',
  description: 'Creating a child bumps the parent version (API-045). Registered only in tests.',
  input: { path: z.strictObject({ itemId: ItemId }), body: z.strictObject({ title: ItemFields.title }) },
  output: z.strictObject({ id: z.string(), title: z.string(), parentId: ItemId, parentVersion: z.int() }),
  rest: { method: 'POST', path: '/test/items/{itemId}/children', successStatus: 201 },
  authz: { minRole: 'planner', scopes: ['plan:write'], group: 'G05', restricted: 'n/a' },
  mutating: true,
  planWrite: true,
  idempotency: 'key',
  problemStatuses: [404],
  audit: { entities: ['testChildren', 'testItems'], actions: ['create', 'update'] },
  examples: [{ name: 'created', request: { path: { itemId: 'gol_01JD5K8Q2M7R4T9W3XAB6C0DEF' }, body: { title: 'c' } }, response: { data: { id: 'mil_01JD5K8Q2M7R4T9W3XAB6C0DEF', title: 'c', parentId: 'gol_01JD5K8Q2M7R4T9W3XAB6C0DEF', parentVersion: 2 }, warnings: [], changeSetId: 'chs_01JD5K8Q2M7R4T9W3XAB6C0DEF' } }],
  handler: async (ctx, input) => {
    const parentId = String(input.path.itemId);
    const result = await ctx.services.changes.apply(changeContext(ctx), { operations: [{ op: 'create', entity: 'testChildren', data: { title: input.body.title, parentId } }] });
    const child = result.entities.find((entity) => entity.entityType === 'testChildren');
    const parent = (await readItem(ctx, parentId)) as StoredDoc;
    return { data: { id: String(child?.entityId), title: String(input.body.title), parentId, parentVersion: parent.version }, location: `/api/v1/test/items/${parentId}`, etag: parent.version, changeSetId: result.changeSetId, warnings: result.warnings };
  },
});

export const testItemList = defineOperation({
  ...base,
  name: 'system.testItemList',
  summary: 'List test items (test only)',
  description: 'A cursor-paginated list over the test entity, to exercise the list grammar. Registered only in tests.',
  input: {},
  output: z.array(ItemView.extend({ children: z.array(z.strictObject({ id: z.string(), title: z.string() })).optional() })),
  rest: { method: 'GET', path: '/test/items', successStatus: 200 },
  mutating: false,
  list: {
    sortable: ['title', 'createdAt', 'version'],
    defaultSort: 'title',
    dateFields: ['createdAt'],
    filters: { title: { type: 'string' }, count: { type: 'number', nullable: true }, note: { type: 'string', nullable: true }, createdAt: { type: 'date' } },
    textFields: ['title'],
    expandable: ['children'],
    mdFields: ['note'],
  },
  examples: [{ name: 'page', response: { data: [], page: { limit: 50, nextCursor: null, hasMore: false } } }],
  handler: async (ctx, input) => {
    const list = input.list as ParsedList;
    const { rows, page } = await runList(ctx.services.db.collection('testItems'), { access: ctx.access, list, spec: testItemList.list as ListSpec, session: ctx.session, toRow: (doc) => viewOf(doc as StoredDoc) });
    if (list.expand.includes('children')) {
      for (const row of rows as (z.infer<typeof ItemView> & { children?: { id: string; title: string }[] })[]) {
        const kids = await ctx.services.db.collection('testChildren').find({ parentId: row.id }).sort({ _id: 1 }).toArray();
        row.children = kids.map((kid) => ({ id: String(kid._id), title: String(kid.title) }));
      }
    }
    return { data: rows, page };
  },
});

export const BASE_TEST_OPERATIONS: readonly OperationDef[] = [testEcho, testFail, testChangeApply];
export const ITEM_TEST_OPERATIONS: readonly OperationDef[] = [testItemGet, testItemCreate, testItemPatch, testChildCreate, testItemList];
