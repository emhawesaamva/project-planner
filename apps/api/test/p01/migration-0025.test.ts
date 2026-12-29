// OWN-D85 (2026-12-22): the stored number of a milestone becomes the number shown and the order. Migration 0025 gives every milestone the number the screens showed until then
// (its position by date), resets the counters and re-applies the `baselines` validator (gone since OWN-D121: 0027 drops an old collection of them). Each case builds the live state before it by hand: records, schema version, validator
// and stored numbers with gaps, out of date order.
import type { Db } from 'mongodb';
import { afterAll, describe, expect, it } from 'vitest';
import { VALIDATORS, buildValidator } from '@pp/schema';
import type { CollectionName } from '@pp/schema';
import { FIXTURE_NOW, loadFixture } from '../../../../fixtures/synthetic/loader.ts';
import { runVerify } from '../../cli/verify.ts';
import type { VerifyDeps } from '../../cli/verify.ts';
import * as migration0025 from '../../migrations/0025-milestone-numbers-in-order.ts';
import { BASELINE_MIGRATION_ID, SQUASHED_MIGRATION_IDS, listMigrationFiles, runMigrations } from '../../src/db/migrations.ts';
import { fixedClock } from '../../src/services/clock.ts';
import { createServices } from '../../src/services/create-services.ts';
import { makeProject } from '../support/projects.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { hasCollection, putOldBaselines } from '../support/old-baselines.ts';
import { latestSchemaVersion, migrationsAfter } from '../support/later-migrations.ts';
import { TEST_MONGO_URI, createTestDb, dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

const MIGRATION = '0025-milestone-numbers-in-order';
const NEXT = migrationsAfter(MIGRATION); // the later scripts run after it
type Json = Record<string, unknown>;
type Row = { _id: string; projectId: string; kind: string; number: number | null; date: string | null; version: number };
const NAMES = Object.keys(VALIDATORS) as CollectionName[];
const storedValidator = async (db: Db, name: string): Promise<string> => {
  const [info] = (await db.listCollections({ name }, { nameOnly: false }).toArray()) as { options?: { validator?: unknown } }[];
  return JSON.stringify(info?.options?.validator ?? null);
};
const generated = (name: string): string => JSON.stringify(buildValidator(VALIDATORS[name as CollectionName] as never));
const differing = async (db: Db): Promise<string[]> => {
  const out: string[] = [];
  for (const name of NAMES) if ((await storedValidator(db, name)) !== generated(name)) out.push(name);
  return out.sort();
};
const properties = (node: Json): Record<string, Json> => node.properties as Record<string, Json>;
const setValidator = (db: Db, name: string, validator: Json) => db.command({ collMod: name, validator, validationLevel: 'strict', validationAction: 'error' });
const all = (db: Db, name: string) => db.collection(name).find({}).sort({ _id: 1 }).toArray();
async function verify(db: Db): Promise<{ code: number; out: string[] }> {
  const out: string[] = [];
  const deps: VerifyDeps = {
    open: async () => ({ db, close: async () => undefined }), services: (handle) => createServices({ db: handle, clock: fixedClock(new Date(FIXTURE_NOW)), config: { nodeEnv: 'test' } }),
    out: (line) => out.push(line), err: (line) => out.push(line),
  };
  return { code: await runVerify([], {}, deps), out };
}

/** The number each milestone was shown with before OWN-D85, written out again here: by date, undated last, then the stored number, then the id. */
function shownBefore(rows: readonly Row[]): Map<string, number | null> {
  const out = new Map<string, number | null>(rows.map((row) => [row._id, null]));
  for (const projectId of new Set(rows.map((row) => row.projectId))) {
    rows.filter((row) => row.projectId === projectId && row.kind === 'milestone')
      .sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || Number(a.number) - Number(b.number) || (a._id < b._id ? -1 : 1))
      .forEach((row, index) => out.set(row._id, index + 1));
  }
  return out;
}

/** A project whose stored numbers are 3, 5, 6, 8, 9, 12 (gaps, ties of dates, two undated) and a deadline, as years of adding and deleting left them; the counter is 13. */
async function gapped(r: Ref, deleted: boolean): Promise<string> {
  const p = await makeProject(r, { type: 'work', startDate: '2027-01-04', lifecycle: 'active' });
  const stored: [string, string | null, number][] = [['U2', null, 5], ['Tie B', '2027-03-01', 8], ['Tie A', '2027-03-01', 3], ['Late', '2027-06-01', 6], ['Early', '2027-02-01', 12], ['U1', null, 9]];
  const ids: string[] = [];
  for (const [name, date] of stored) ids.push((await r.call('POST', `/projects/${p.key}/milestones`, { body: { name, date } })).body.data.id);
  expect((await r.call('POST', `/projects/${p.key}/milestones`, { body: { kind: 'deadline', name: 'Limit', date: '2027-01-15', deadlineType: 'hard' } })).status).toBe(201);
  if (deleted) expect((await r.call('DELETE', `/projects/${p.key}`, { ifMatch: (await r.call('GET', `/projects/${p.key}`)).body.data.version })).status).toBe(200);
  await r.db.collection('milestones').updateMany({ projectId: p.id, kind: 'milestone' }, { $set: { number: null } });
  for (const [index, [, , number]] of stored.entries()) await r.db.collection('milestones').updateOne({ _id: ids[index] as never }, { $set: { number } });
  await r.db.collection('projects').updateOne({ _id: p.id as never }, { $set: { nextMilestoneNumber: 13 } });
  return p.id;
}
const order = async (db: Db, projectId: string) => (await db.collection('milestones').find({ projectId, kind: 'milestone' }).sort({ number: 1 }).toArray()).map((row) => [row.number, row.name]);
const EXPECTED = [[1, 'Early'], [2, 'Tie A'], [3, 'Tie B'], [4, 'Late'], [5, 'U2'], [6, 'U1']];

describe('migration 0025 (OWN-D85 the stored number is the order)', () => {
  it('OWN-D85 [api] on a live-shaped database (schemaVersion 24, numbers with gaps, ties, undated ones, deadlines, a soft-deleted project), 0025 gives every milestone the number it was shown with, resets the counters, moves no date, version or history, and repeats as a no-op', async () => {
    const db = await createTestDb('mig0025');
    const r = await refApp({ db });
    await loadFixture(db, { target: 'plan', uri: TEST_MONGO_URI, dbName: db.databaseName, nodeEnv: 'test' });
    try {
      // ---- the state before 0025 ----
      const live = await gapped(r, false);
      const gone = await gapped(r, true);
      await putOldBaselines(db);
      await db.collection('settings').updateOne({ _id: 'settings' as never }, { $set: { schemaVersion: 24 } });
      await db.collection('migrations').deleteMany({ _id: { $in: [MIGRATION, ...NEXT] as never[] } });
      expect(await differing(db)).toEqual([]);
      expect(await r.services.ready()).toBe(false); // schemaVersion 24 is behind the code
      expect((await verify(db)).out.find((line) => line.includes('milestone numbers'))).toMatch(/^FAIL/);
      const before = (await all(db, 'milestones')) as unknown as Row[];
      const shown = shownBefore(before);
      const projects = await all(db, 'projects');
      const kept = { auditLog: await all(db, 'auditLog'), changeSets: await all(db, 'changeSets'), changeFeed: await all(db, 'changeFeed') };

      // ---- the deploy's migrate step ----
      const logged: string[] = [];
      expect((await runMigrations(db, { log: (line) => logged.push(line) })).applied).toEqual([MIGRATION, ...NEXT]);
      const text = logged.join('\n');
      expect(text).toContain('validators re-applied (OWN-D85): baselines');
      const key = String(projects.find((project) => String(project._id) === live)?.key);
      expect(text).toContain(`project ${key}: 5 of 6 milestone numbers changed, the next is 7`);
      expect(await differing(db)).toEqual([]);
      const after = (await all(db, 'milestones')) as unknown as Row[];
      expect(after).toEqual(before.map((row) => ({ ...row, number: shown.get(row._id) }))); // the number and nothing else: no date, no version, no stamp
      for (const id of [live, gone]) expect(await order(db, id)).toEqual(EXPECTED);
      const counts = new Map<string, number>();
      for (const row of after) if (row.kind === 'milestone') counts.set(row.projectId, (counts.get(row.projectId) ?? 0) + 1);
      expect(await all(db, 'projects')).toEqual(projects.map((project) => ({ ...project, nextMilestoneNumber: (counts.get(String(project._id)) ?? 0) + 1 })));
      for (const name of ['auditLog', 'changeSets', 'changeFeed'] as const) expect(await all(db, name), name).toEqual(kept[name]);
      expect(await r.services.ready()).toBe(true);
      const checked = await verify(db);
      expect(checked.code, checked.out.join('\n')).toBe(0);

      expect(await hasCollection(db, 'baselines')).toBe(false); // OWN-D121: 0026 went over the old snapshots and 0027 dropped them

      // the deleted project comes back in order, and an old change set can be undone: the add of "Late" (its milestone was number 4 of 6)
      expect((await r.call('POST', `/projects/${gone}/restore`, { body: {} })).status).toBeLessThan(300);
      expect(await order(db, gone)).toEqual(EXPECTED);
      const late = after.find((row) => row.projectId === live && row.number === 4) as Row;
      const added = (await db.collection('auditLog').findOne({ entityId: late._id, action: 'create' })) as unknown as { changeSetId: string };
      const undone = await r.call('POST', `/changes/${added.changeSetId}/undo`, { body: {} });
      expect(undone.status, JSON.stringify(undone.body)).toBe(201);
      expect(await order(db, live)).toEqual([[1, 'Early'], [2, 'Tie A'], [3, 'Tie B'], [4, 'U2'], [5, 'U1']]);
      expect((await r.call('POST', `/changes/${added.changeSetId}/redo`, { body: {} })).status).toBe(201);
      expect((await order(db, live)).at(-1)).toEqual([6, 'Late']); // the old add named no number: the end

      // a second run is a no-op, and the script itself repeats harmlessly on numbers that follow the dates
      expect((await runMigrations(db)).applied).toEqual([]);
      const now = { milestones: await all(db, 'milestones'), projects: await all(db, 'projects') };
      const again = async (): Promise<string | undefined> => {
        const lines: string[] = [];
        const session = db.client.startSession();
        try {
          await session.withTransaction(async () => { lines.length = 0; await migration0025.up({ db, session, log: (line) => lines.push(line), now: new Date(FIXTURE_NOW) }); });
        } finally {
          await session.endSession();
        }
        return lines.at(-1);
      };
      expect(await again()).toBe('milestones: the numbers are already the order, nothing changed'); // "Late" stays number 6 although its date is earlier
      expect({ milestones: await all(db, 'milestones'), projects: await all(db, 'projects') }).toEqual(now);
      await db.collection('migrations').deleteOne({ _id: MIGRATION as never });
      expect(await again()).toBe('milestones: 3 numbers changed'); // without its record it would: "Late" is 4 by date
      expect(await again()).toBe('milestones: 0 numbers changed');
    } finally {
      await r.close();
    }
  });

  it('OWN-D85 [api] the chain 0022 to 0025 applies in order from schemaVersion 21 and ends with every generated validator in place and every project numbered 1 to N', async () => {
    const db = await createTestDb('mig0025');
    const r = await refApp({ db });
    await loadFixture(db, { target: 'plan', uri: TEST_MONGO_URI, dbName: db.databaseName, nodeEnv: 'test' });
    try {
      const live = await gapped(r, false);
      const text = (name: string, validator: Json) => JSON.parse(JSON.stringify(validator).replaceAll('"placeholder","project-manager"', '"placeholder"')) as { $jsonSchema: Json } & Json & { name?: typeof name };
      const people = text('people', JSON.parse(generated('people')) as Json);
      delete properties(people.$jsonSchema).company;
      people.$jsonSchema.required = (people.$jsonSchema.required as string[]).filter((name) => name !== 'company');
      const settings = JSON.parse(generated('settings')) as { $jsonSchema: Json } & Json;
      Object.assign(properties(settings.$jsonSchema).loadBands as Json, { minItems: 4, maxItems: 4 });
      const old = [0.75, 1, 1.25, 1.5];
      await db.collection('people').updateMany({}, { $unset: { company: '' } }, { bypassDocumentValidation: true });
      await db.collection('settings').updateOne({ _id: 'settings' as never }, { $set: { schemaVersion: 21, loadBands: old } }, { bypassDocumentValidation: true });
      await putOldBaselines(db);
      for (const [name, validator] of [['people', people], ['settings', settings]] as const) await setValidator(db, name, validator);
      await db.collection('migrations').deleteMany({ _id: { $ne: '__lock' as never } });
      const record = (id: string, checksum: string) => ({ _id: id, appliedAt: new Date('2026-12-21T12:58:00Z'), appVersion: '0.0.0', checksum, durationMs: 1, status: 'applied' });
      await db.collection('migrations').insertMany([...SQUASHED_MIGRATION_IDS.map((id) => record(id, 'a'.repeat(64))), record(BASELINE_MIGRATION_ID, String(listMigrationFiles()[0]?.checksum))] as never[]);
      expect(await differing(db)).toEqual(['people', 'settings']);

      expect((await runMigrations(db)).applied).toEqual(['0022-person-company', '0023-load-bands-five', '0024-person-kind-project-manager', MIGRATION, ...NEXT]);
      expect(await differing(db)).toEqual([]);
      expect(await order(db, live)).toEqual(EXPECTED);
      expect(await db.collection('settings').findOne({ _id: 'settings' as never })).toMatchObject({ schemaVersion: latestSchemaVersion() });
      expect(await r.services.ready()).toBe(true);
      const checked = await verify(db);
      expect(checked.code, checked.out.join('\n')).toBe(0);
      expect((await runMigrations(db)).applied).toEqual([]);
    } finally {
      await r.close();
    }
  });
});
