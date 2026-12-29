// OWN-D122 (2026-12-26): migration 0028 turns the person kind `external` into `consultant` and removes the capacity rows of stakeholders; the history stays as it was written, and
// undo and redo read it. The case makes real changes through the API, puts the old values back where the build before stored them, and runs the migration.
import type { Db } from 'mongodb';
import { afterAll, describe, expect, it } from 'vitest';
import { VALIDATORS, buildValidator } from '@pp/schema';
import type { CollectionName } from '@pp/schema';
import { FIXTURE_NOW, loadFixture } from '../../../../fixtures/synthetic/loader.ts';
import { runVerify } from '../../cli/verify.ts';
import type { VerifyDeps } from '../../cli/verify.ts';
import * as migration0028 from '../../migrations/0028-person-kinds.ts';
import { runMigrations } from '../../src/db/migrations.ts';
import { fixedClock } from '../../src/services/clock.ts';
import { createServices } from '../../src/services/create-services.ts';
import { latestSchemaVersion, migrationsAfter } from '../support/later-migrations.ts';
import { makeProject } from '../support/projects.ts';
import { refApp } from '../support/ref.ts';
import { TEST_MONGO_URI, createTestDb, dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

const MIGRATION = '0028-person-kinds';
const NEXT = migrationsAfter(MIGRATION);
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const generated = (name: CollectionName): Json => JSON.parse(JSON.stringify(buildValidator(VALIDATORS[name] as never))) as Json;
const differing = async (db: Db): Promise<string[]> => {
  const out: string[] = [];
  for (const name of Object.keys(VALIDATORS) as CollectionName[]) {
    const [info] = (await db.listCollections({ name }, { nameOnly: false }).toArray()) as { options?: { validator?: unknown } }[];
    if (JSON.stringify(info?.options?.validator ?? null) !== JSON.stringify(generated(name))) out.push(name);
  }
  return out.sort();
};
async function dump(db: Db): Promise<Record<string, Json[]>> {
  const out: Record<string, Json[]> = {};
  for (const { name } of await db.listCollections({}, { nameOnly: true }).toArray()) out[name] = (await db.collection(name).find({}).sort({ _id: 1 }).toArray()) as Json[];
  return out;
}
async function verify(db: Db): Promise<{ code: number; out: string[] }> {
  const out: string[] = [];
  const deps: VerifyDeps = {
    open: async () => ({ db, close: async () => undefined }), services: (handle) => createServices({ db: handle, clock: fixedClock(new Date(FIXTURE_NOW)), config: { nodeEnv: 'test' } }),
    out: (line) => out.push(line), err: (line) => out.push(line),
  };
  return { code: await runVerify([], {}, deps), out };
}
const ok = async (answer: Promise<{ status: number; body: Json }>): Promise<Json> => {
  const got = await answer;
  expect(got.status, JSON.stringify(got.body)).toBeLessThan(300);
  return got.body;
};
const A = [{ from: null, percent: 60, note: null }];
const B = [{ from: null, percent: 60, note: null }, { from: '2027-01-04', percent: 40, note: null }];
/** The words and rows of the build before: `consultant` was `external`, wherever a person's kind is written. */
const aged = (value: unknown): unknown => JSON.parse(JSON.stringify(value).replaceAll('"consultant"', '"external"'));

describe('migration 0028 (OWN-D122 the person kinds)', () => {
  it('OWN-D122-AC-01 OWN-D122-AC-02 [api] on a live-shaped database (schemaVersion 27) external people become consultants and stakeholders lose their capacity rows, nothing else changes, a second run changes nothing, and undo and redo of the old history work', async () => {
    const db = await createTestDb('mig0028');
    const r = await refApp({ db });
    await loadFixture(db, { target: 'plan', uri: TEST_MONGO_URI, dbName: db.databaseName, nodeEnv: 'test' });
    try {
      // ---- real changes ----
      const make = async (name: string, kind: string, capacity: Json[] = A): Promise<Json> => (await ok(r.call('POST', '/people', { body: { name, kind, capacity } })));
      const patch = async (id: string, body: Json): Promise<string> => (await ok(r.call('PATCH', `/people/${id}`, { ifMatch: ((await db.collection('people').findOne({ _id: id as never })) as unknown as Json).version, body }))).changeSetId as string;
      const vendor = (await make('Vendor One', 'consultant')).data.id as string;
      const removed = (await make('Vendor Gone', 'consultant')).data as Json;
      await ok(r.call('DELETE', `/people/${removed.id}`, { ifMatch: removed.version }));
      const joined = (await make('Joined', 'consultant')).data.id as string;
      const toTeam = await patch(joined, { kind: 'team' }); // external -> team
      const createdAsVendor = await make('Undo Me', 'consultant');
      // three people who are stakeholders by the time 0028 runs
      const capacityOnly = (await make('Stake Capacity', 'team')).data.id as string;
      const capacitySet = await patch(capacityOnly, { capacity: B });
      const mixed = (await make('Stake Mixed', 'team')).data.id as string;
      const mixedSet = await patch(mixed, { capacity: B, team: 'Finance' });
      const turned = (await make('Stake Turned', 'team')).data.id as string;
      const fromStakeholder = await patch(turned, { team: 'Legal' }); // stands for stakeholder -> team, below
      const p = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2027-01-04', sizeDays: 5 });
      await ok(r.call('POST', `/projects/${p.key}/assignments`, { body: { personId: mixed, allocationPercent: 30 } }));

      // ---- the state before 0028: the old word everywhere, stakeholders with rows ----
      const people = generated('people');
      people.$jsonSchema.properties.kind.enum = (people.$jsonSchema.properties.kind.enum as string[]).map((kind) => (kind === 'consultant' ? 'external' : kind));
      await db.command({ collMod: 'people', validator: people, validationLevel: 'strict', validationAction: 'error' });
      await db.collection('people').updateMany({ kind: 'consultant' }, { $set: { kind: 'external' } });
      await db.collection('people').updateMany({ _id: { $in: [capacityOnly, mixed] as never[] } }, { $set: { kind: 'stakeholder' } });
      for (const doc of (await db.collection('auditLog').find({ entityType: 'people' }).toArray()) as Json[]) {
        const diff = doc.changeSetId === fromStakeholder ? [{ path: '/kind', before: 'stakeholder', after: 'team' }] : aged(doc.diff);
        await db.collection('auditLog').updateOne({ _id: doc._id as never }, { $set: { diff } });
      }
      for (const doc of (await db.collection('changeSets').find({ 'operations.entity': 'people' }).toArray()) as Json[]) {
        const operations = doc._id === fromStakeholder ? [{ ...doc.operations[0], data: { kind: 'team' } }] : aged(doc.operations);
        await db.collection('changeSets').updateOne({ _id: doc._id as never }, { $set: { operations } });
      }
      await db.collection('settings').updateOne({ _id: 'settings' as never }, { $set: { schemaVersion: 27 } });
      await db.collection('migrations').deleteMany({ _id: { $in: [MIGRATION, ...NEXT] as never[] } });
      expect(await differing(db)).toContain('people');
      expect(await r.services.ready()).toBe(false);
      const before = await dump(db);
      const externals = (before.people ?? []).filter((doc) => doc.kind === 'external');
      expect(externals.map((doc) => doc.name).sort()).toEqual(['Quinn', 'Undo Me', 'Vendor Gone', 'Vendor One']); // a soft-deleted one and the fixture's among them
      expect(JSON.stringify(before.auditLog)).toContain('"external"');

      // ---- the deploy's migrate step ----
      const logged: string[] = [];
      expect((await runMigrations(db, { log: (line) => logged.push(line) })).applied).toEqual([MIGRATION, ...NEXT]);
      expect(logged.join('\n')).toContain('validators re-applied (OWN-D122): people');
      expect(logged.join('\n')).toContain('people: external -> consultant 4, capacity removed from stakeholders 2; allocations held by stakeholders that count for nothing now: 1');
      expect(logged.join('\n')).not.toMatch(/Vendor|Stake/); // counts only
      expect(await differing(db)).toEqual([]);
      const after = await dump(db);
      const expected = { ...before, people: (before.people ?? []).map((doc) => ({ ...doc, ...(doc.kind === 'external' ? { kind: 'consultant' } : {}), ...(doc.kind === 'stakeholder' ? { capacity: [] } : {}) })) };
      for (const name of Object.keys(expected)) if (!['migrations', 'settings'].includes(name)) expect(after[name], name).toEqual((expected as Record<string, Json[]>)[name]);
      expect(after.settings).toEqual([{ ...before.settings?.[0], schemaVersion: latestSchemaVersion() }]);
      expect(after.people?.find((doc) => doc._id === vendor)).toMatchObject({ kind: 'consultant', capacity: A });
      expect(await r.services.ready()).toBe(true);
      const checked = await verify(db);
      expect(checked.code, checked.out.join('\n')).toBe(0);

      // a second run is a no-op, and so is the script itself
      expect((await runMigrations(db)).applied).toEqual([]);
      const lines: string[] = [];
      const session = db.client.startSession();
      try {
        await session.withTransaction(async () => { lines.length = 0; await migration0028.up({ db, session, log: (line) => lines.push(line), now: new Date(FIXTURE_NOW) }); });
      } finally {
        await session.endSession();
      }
      expect(lines).toEqual(['people: external -> consultant 0, capacity removed from stakeholders 0; allocations held by stakeholders that count for nothing now: 1']);
      expect(await dump(db)).toEqual(after);

      // ---- the old history still works ----
      const one = async (id: string): Promise<Json> => (await db.collection('people').findOne({ _id: id as never })) as unknown as Json;
      const undo = (id: string) => r.call('POST', `/changes/${id}/undo`, { body: {} });
      const redo = (id: string) => r.call('POST', `/changes/${id}/redo`, { body: {} });
      await ok(undo(toTeam));
      expect(await one(joined)).toMatchObject({ kind: 'consultant', capacity: A });
      await ok(redo(toTeam));
      expect(await one(joined)).toMatchObject({ kind: 'team' });
      await ok(undo(createdAsVendor.changeSetId));
      expect((await one(createdAsVendor.data.id)).deletedAt).not.toBeNull();
      // capacity rows recorded before never return to a stakeholder: the rest of the change is reversed; a change of nothing else is refused
      await ok(undo(mixedSet));
      expect(await one(mixed)).toMatchObject({ kind: 'stakeholder', team: null, capacity: [] });
      const refused = await undo(capacitySet);
      expect(refused.status, JSON.stringify(refused.body)).toBe(409);
      expect(refused.body).toMatchObject({ code: 'undo_blocked', reason: 'nothing_to_undo' });
      expect(await one(capacityOnly)).toMatchObject({ kind: 'stakeholder', capacity: [] });
      await ok(undo(fromStakeholder));
      expect(await one(turned)).toMatchObject({ kind: 'stakeholder', capacity: [] });
      expect((await verify(db)).code).toBe(0);
    } finally {
      await r.close();
    }
  });
});
