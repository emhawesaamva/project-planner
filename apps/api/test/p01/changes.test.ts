import { afterAll, describe, expect, it } from 'vitest';
import { AuditEntityType, RETIRED_ENTITY_TYPES, COLLECTION_NAMES, SECRET_PATHS } from '@pp/schema';
import { createServices } from '../../src/services/create-services.ts';
import { fixedClock } from '../../src/services/clock.ts';
import { systemPrincipal } from '../../src/services/system-context.ts';
import { redactDiff, diffUpdate } from '../../src/services/changes/diff.ts';
import type { ChangeContext } from '../../src/services/changes/change-set.ts';
import type { StoredDoc } from '../../src/services/changes/entity-def.ts';
import { DomainError } from '../../src/problem/problem.ts';
import { dropTestDbs, createTestDb } from '../support/testdb.ts';
import { AS_OWNER, buildTestApp } from '../support/test-app.ts';
import { migratedTestDb, testEntities } from '../support/test-entity.ts';
import { BASE_TEST_OPERATIONS } from '../support/test-registry.ts';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';

afterAll(dropTestDbs);

const NOW = new Date('2026-12-04T15:04:05.123Z');
const owner: ChangeContext = {
  access: { userId: 'usr_owner', role: 'owner', tokenId: null, scopes: new Set(), includeRestricted: true, restrictedProjectIds: 'all', channel: 'ui' },
  actor: { userId: 'usr_owner', tokenId: null, name: 'Owner', tool: null },
  channel: 'ui',
  requestId: 'req_01JD5K8Q2M7R4T9W3XAB6C0DEF',
};

async function setup() {
  const db = await migratedTestDb(await createTestDb('chg'));
  const services = createServices({ db, clock: fixedClock(NOW), config: { nodeEnv: 'test' }, entities: testEntities });
  return { db, services, changes: services.changes };
}

async function failure(promise: Promise<unknown>): Promise<DomainError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof DomainError) return error;
    throw error;
  }
  throw new Error('expected a DomainError');
}

describe('the change-set core', () => {
  it('P01-AC-10 [api] ordered operations, all errors collected (max 100), all-or-nothing rollback, one audit record per changed document sharing at/requestId/changeSetId/reason/actor, a changeSets and a changeFeed record with a monotonic seq, version +1', async () => {
    const { db, services, changes } = await setup();

    // ordered operations; one audit record per changed document sharing the commit's header
    const first = await changes.apply({ ...owner, requestId: 'req_first00001' }, {
      reason: 'seed the test entity',
      operations: [
        { op: 'create', entity: 'testItems', data: { title: 'x', count: 1 } },
        { op: 'create', entity: 'testItems', data: { title: 'y' } },
      ],
    });
    expect(first.seq).toBe(1);
    expect(first.entities.map((entity) => [entity.action, entity.versionBefore, entity.versionAfter])).toEqual([['create', null, 1], ['create', null, 1]]);
    const [x, y] = first.entities.map((entity) => entity.entityId) as [string, string];
    const audit = await services.audit.byChangeSet(owner.access, first.changeSetId as string);
    expect(audit).toHaveLength(2);
    for (const record of audit) {
      expect(record).toMatchObject({ at: NOW, requestId: 'req_first00001', changeSetId: first.changeSetId, reason: 'seed the test entity', actor: { userId: 'usr_owner', tokenId: null, name: 'Owner' }, channel: 'ui', cascade: false, versionAfter: 1, entityType: 'testItems' });
    }
    expect(audit.map((record) => record.diff[0]?.path)).toEqual(['', '']);
    const changeSet = await db.collection('changeSets').findOne({ _id: first.changeSetId as never });
    expect(changeSet).toMatchObject({ seq: 1, summary: '2 created', idMap: {}, undoes: null, redoes: null, reason: 'seed the test entity', requestId: 'req_first00001' });
    expect((changeSet as unknown as { operations: unknown[] }).operations).toHaveLength(2);
    expect(await db.collection('changeFeed').findOne({ _id: 1 as never })).toMatchObject({ changeSetId: first.changeSetId, entities: [expect.objectContaining({ entityId: x, action: 'create', version: 1, label: 'x', changedPaths: [] }), expect.objectContaining({ entityId: y })] });

    // update and delete: version +1, seq monotonic, diffs
    const second = await changes.apply(owner, { operations: [{ op: 'update', entity: 'testItems', id: x, expectedVersion: 1, data: { title: 'x2' } }, { op: 'delete', entity: 'testItems', id: y, expectedVersion: 1 }] });
    expect(second.seq).toBe(2);
    expect(second.entities.map((entity) => [entity.action, entity.versionBefore, entity.versionAfter])).toEqual([['update', 1, 2], ['delete', 1, null]]);
    expect(await db.collection('testItems').findOne({ _id: x as never })).toMatchObject({ title: 'x2', version: 2, updatedBy: 'usr_owner' });
    expect(await db.collection('testItems').countDocuments({ _id: y as never })).toBe(0);
    const secondAudit = await services.audit.byChangeSet(owner.access, second.changeSetId as string);
    expect(secondAudit.find((record) => record.action === 'update')).toMatchObject({ versionAfter: 2, diff: [{ path: '/title', before: 'x', after: 'x2' }] });
    expect(secondAudit.find((record) => record.action === 'delete')).toMatchObject({ versionAfter: null, diff: [{ path: '', before: expect.objectContaining({ title: 'y' }), after: null }] });
    expect(await db.collection('changeFeed').findOne({ _id: 2 as never })).toMatchObject({ entities: [expect.objectContaining({ action: 'update', changedPaths: ['/title'], version: 2 }), expect.objectContaining({ action: 'delete', version: null })] });

    // a no-op writes nothing: no version bump, no audit, no change set, no feed (DM-023, DM-547)
    const noop = await changes.apply(owner, { operations: [{ op: 'update', entity: 'testItems', id: x, expectedVersion: 2, data: { title: 'x2' } }] });
    expect(noop).toMatchObject({ changeSetId: null, seq: null, entities: [] });
    expect(await db.collection('testItems').findOne({ _id: x as never })).toMatchObject({ version: 2 });
    expect(await db.collection('changeSets').countDocuments()).toBe(2);
    const mixed = await changes.apply(owner, { operations: [{ op: 'update', entity: 'testItems', id: x, expectedVersion: 2, data: { title: 'x2' } }, { op: 'create', entity: 'testItems', data: { title: 'z' } }] });
    expect(mixed.entities.map((entity) => entity.action)).toEqual(['create']);
    expect(mixed.seq).toBe(3);

    // all errors are collected with their operation paths, and nothing is written
    const before = { items: await db.collection('testItems').countDocuments(), audit: await db.collection('auditLog').countDocuments(), seq: (await db.collection('counters').findOne({ _id: 'changeSeq' as never }))?.value };
    const bad = await failure(changes.apply(owner, { operations: [
      { op: 'update', entity: 'testItems', id: x, expectedVersion: 2, data: { title: 'fine' } },
      { op: 'create', entity: 'testItems', data: { title: '' } },
      { op: 'create', entity: 'testItems', data: { count: 1000 } },
      { op: 'create', entity: 'testItems', data: { title: 'ok', extra: true } },
    ] }));
    expect(bad.code).toBe('validation');
    expect(bad.errors?.map((error) => [error.path, error.code, error.operationIndex])).toEqual([
      ['/operations/1/data/title', 'too_small', 1],
      ['/operations/2/data/title', 'invalid_type', 2],
      ['/operations/2/data/count', 'too_big', 2],
      ['/operations/3/data/extra', 'unrecognized_keys', 3],
    ]);
    // the cap: at most 100 errors however many operations are wrong
    const many = await failure(changes.apply(owner, { operations: Array.from({ length: 150 }, () => ({ op: 'create', entity: 'testItems', data: {} })) }));
    expect(many.errors).toHaveLength(100);
    // an envelope error names the operation path too
    const envelope = await failure(changes.apply(owner, { operations: [{ op: 'create', entity: 'nope', data: {} }] }));
    expect(envelope.errors?.[0]?.path).toMatch(/^\/operations\/0/);
    expect(await db.collection('testItems').countDocuments()).toBe(before.items);
    expect(await db.collection('auditLog').countDocuments()).toBe(before.audit);

    // preconditions: missing expectedVersion is 428, stale is 409 with the current document, unknown is 404
    const missing = await failure(changes.apply(owner, { operations: [{ op: 'update', entity: 'testItems', id: x, data: { title: 'a' } }] }));
    expect([missing.code, missing.errors?.[0]?.path]).toEqual(['precondition_required', '/operations/0/expectedVersion']);
    const stale = await failure(changes.apply(owner, { operations: [{ op: 'create', entity: 'testItems', data: { title: 'q' } }, { op: 'update', entity: 'testItems', id: x, expectedVersion: 1, data: { title: 'a' } }] }));
    expect(stale.code).toBe('version_conflict');
    expect(stale.extra).toMatchObject({ entityType: 'testItems', entityId: x, expectedVersion: 1, currentVersion: 2, operationIndex: 1, current: expect.objectContaining({ id: x, version: 2, title: 'x2' }) });
    const unknown = await failure(changes.apply(owner, { operations: [{ op: 'delete', entity: 'testItems', id: 'gol_00000000000000000000000000', expectedVersion: 1 }] }));
    expect(unknown.code).toBe('not_found');
    expect(await db.collection('testItems').countDocuments()).toBe(before.items); // the create of the failed set above did not survive

    // authorization runs first: another actor writes nothing (REL-117)
    const stranger = await failure(changes.apply({ ...owner, actor: { ...owner.actor, userId: 'usr_01JD5K8Q2M7R4T9W3XAB6C0DEF' } }, { operations: [{ op: 'create', entity: 'testItems', data: { title: 'no' } }] }));
    expect(stranger.code).toBe('forbidden');

    // all-or-nothing in the middle of the commit: a clashing feed record makes the last insert fail; every earlier write rolls back
    const nextSeq = (before.seq ?? 0) + 1;
    await db.collection('changeFeed').insertOne({
      _id: nextSeq as never,
      at: NOW,
      changeSetId: services.ids.next('chs'),
      actor: { userId: 'usr_system', tokenId: null, name: 'system' },
      channel: 'system',
      reason: null,
      proposalId: null,
      undoes: null,
      redoes: null,
      projectIds: [],
      entities: [{ entityType: 'testItems', entityId: 'x', projectId: null, projectKey: null, action: 'create', version: 1, label: 'blocker', changedPaths: [], externalRefs: [] }],
    });
    await expect(changes.apply(owner, { operations: [{ op: 'create', entity: 'testItems', data: { title: 'doomed' } }, { op: 'update', entity: 'testItems', id: x, expectedVersion: 2, data: { title: 'doomed2' } }] })).rejects.toThrow();
    expect(await db.collection('testItems').countDocuments({ title: 'doomed' })).toBe(0);
    expect(await db.collection('testItems').findOne({ _id: x as never })).toMatchObject({ title: 'x2', version: 2 });
    expect(await db.collection('auditLog').countDocuments()).toBe(before.audit);
    expect(await db.collection('changeSets').countDocuments()).toBe(3);
    expect((await db.collection('counters').findOne({ _id: 'changeSeq' as never }))?.value).toBe(before.seq);
    await db.collection('changeFeed').deleteOne({ _id: nextSeq as never });
    // the sequence stays gap-free after the abort
    const retried = await changes.apply(owner, { operations: [{ op: 'create', entity: 'testItems', data: { title: 'after' } }] });
    expect(retried.seq).toBe(nextSeq);

    // concurrent change sets: distinct, gap-free, monotonic seqs
    const burst = await Promise.all(Array.from({ length: 6 }, (_, index) => changes.apply(owner, { operations: [{ op: 'create', entity: 'testItems', data: { title: `c${index}` } }] })));
    const seqs = burst.map((result) => result.seq as number).sort((a, b) => a - b);
    expect(seqs).toEqual(Array.from({ length: 6 }, (_, index) => nextSeq + 1 + index));
    const feed = await db.collection<{ _id: number }>('changeFeed').find().sort({ _id: 1 }).toArray();
    expect(feed.map((record) => record._id)).toEqual(Array.from({ length: feed.length }, (_, index) => index + 1));
    expect(await db.collection('changeSets').countDocuments()).toBe(feed.length);

    // the stored change sets and feed records are what their schemas say (the collection validators accepted them), and
    // the same service runs as usr_system on the system channel
    const system = systemPrincipal('cli');
    const viaSystem = await changes.apply({ access: system.access, actor: system.actor, channel: 'system', requestId: 'req_system0001' }, { operations: [{ op: 'create', entity: 'testItems', data: { title: 'seeded' } }] });
    expect(await services.audit.byChangeSet(owner.access, viaSystem.changeSetId as string)).toEqual([expect.objectContaining({ actor: { userId: 'usr_system', tokenId: null, name: 'cli' }, channel: 'system' })]);
  });

  it('the same core behind an operation answers the envelope with changeSetId, and a failure answers a problem document', async () => {
    const db = await migratedTestDb(await createTestDb('chg'));
    const { app, close } = await buildTestApp({ db, operations: [...PRODUCTION_OPERATIONS, ...BASE_TEST_OPERATIONS], entities: testEntities });
    try {
      const ok = await app.inject({ method: 'POST', url: '/api/v1/test/changes', headers: AS_OWNER, payload: { reason: 'hello', operations: [{ op: 'create', entity: 'testItems', data: { title: 'viaHttp' } }] } });
      expect(ok.statusCode).toBe(200);
      expect(ok.json()).toMatchObject({ data: { entities: [{ entityType: 'testItems', action: 'create', versionAfter: 1 }] }, warnings: [], changeSetId: expect.stringMatching(/^chs_/) });
      const bad = await app.inject({ method: 'POST', url: '/api/v1/test/changes', headers: AS_OWNER, payload: { operations: [{ op: 'create', entity: 'testItems', data: {} }] } });
      expect(bad.statusCode).toBe(422);
      expect(bad.json()).toMatchObject({ code: 'validation', errors: [{ source: 'body', path: '/operations/0/data/title', operationIndex: 0 }] });
      expect((await app.inject({ method: 'POST', url: '/api/v1/test/changes', payload: { operations: [] } })).statusCode).toBe(401);
    } finally {
      await close();
    }
  });
});

describe('audit', () => {
  it('P01-AC-12 [api] the audit repository exposes no update or delete; secret paths never appear in diffs; entity types are plural collection names', async () => {
    const { db, services, changes } = await setup();

    // no update or delete: the repository's whole surface is insertMany and queries, and it is frozen
    const surface = Object.keys(services.audit).sort();
    expect(surface).toEqual(['byChangeSet', 'byEntity', 'find', 'insertMany', 'query']); // P10a added the two reads of audit.query|get; still no mutator
    expect(Object.isFrozen(services.audit)).toBe(true);
    for (const name of surface) expect(name).not.toMatch(/update|delete|remove|replace|drop/i);

    // secrets: the test entity declares /apiSecret as secret; the plaintext appears in no audit, change set or feed record
    const created = await changes.apply(owner, { operations: [{ op: 'create', entity: 'testItems', data: { title: 't', apiSecret: 'sekret-plain-123' } }] });
    const id = created.entities[0]?.entityId as string;
    const updated = await changes.apply(owner, { operations: [{ op: 'update', entity: 'testItems', id, expectedVersion: 1, data: { apiSecret: 'sekret-other-456', title: 't2' } }] });
    await changes.apply(owner, { operations: [{ op: 'delete', entity: 'testItems', id, expectedVersion: 2 }] });
    const everything = JSON.stringify([
      await db.collection('auditLog').find().toArray(),
      await db.collection('changeSets').find().toArray(),
      await db.collection('changeFeed').find().toArray(),
    ]);
    expect(everything).not.toMatch(/sekret-/);
    expect(everything).toContain('[secret]');
    const updateAudit = (await services.audit.byChangeSet(owner.access, updated.changeSetId as string))[0];
    expect(updateAudit?.diff).toEqual(expect.arrayContaining([{ path: '/apiSecret', before: '[secret]', after: '[secret]' }, { path: '/title', before: 't', after: 't2' }]));

    // the registry of DM-851 governs users and apiTokens: a path on, under or above a secret path is hidden
    expect(SECRET_PATHS.users).toEqual(['/passwordHash', '/totp/secretEnc', '/recoveryCodes']);
    const userBefore = { _id: 'usr_owner', version: 1, name: 'A', passwordHash: '$argon2id$old', totp: null, recoveryCodes: [] } as unknown as StoredDoc;
    const userAfter = { ...userBefore, name: 'B', passwordHash: '$argon2id$new', totp: { secretEnc: 'CIPHER', lastStep: 0, enabledAt: null }, recoveryCodes: [{ hash: '$argon2id$rc', usedAt: null }] } as unknown as StoredDoc;
    const redacted = JSON.stringify(redactDiff(diffUpdate(userBefore, userAfter), SECRET_PATHS.users ?? []));
    expect(redacted).not.toMatch(/argon2id|CIPHER/);
    expect(redacted).toContain('"path":"/name"');
    const createDoc = JSON.stringify(redactDiff([{ path: '', before: null, after: { name: 'A', passwordHash: '$argon2id$x', totp: { secretEnc: 'CIPHER2' } } }], SECRET_PATHS.users ?? []));
    expect(createDoc).not.toMatch(/argon2id|CIPHER2/);
    expect(JSON.stringify(redactDiff([{ path: '/totp', before: null, after: { secretEnc: 'CIPHER3', lastStep: 1 } }], SECRET_PATHS.users ?? []))).not.toContain('CIPHER3');

    // entity types are plural collection names (R9): the audited type equals the collection, the enum is collections plus three events and the retired types that kept records name (OWN-D120)
    for (const record of await db.collection('auditLog').find().toArray()) expect(record.entityType).toBe('testItems');
    const eventTypes = ['export', 'backup', 'migration'];
    for (const type of AuditEntityType.options) expect([...COLLECTION_NAMES, ...eventTypes, ...RETIRED_ENTITY_TYPES], type).toContain(type);
    // the validator refuses a singular or unknown entity type
    const record = (await db.collection('auditLog').findOne({})) as Record<string, unknown>;
    await expect(db.collection('auditLog').insertOne({ ...record, _id: 'aud_00000000000000000000000001' as never, entityType: 'testItem' })).rejects.toThrow();
    expect(PRODUCTION_OPERATIONS.every((operation) => operation.audit === 'none' || operation.audit.entities.every((entity) => (AuditEntityType.options as readonly string[]).includes(entity)))).toBe(true);
  });
});
