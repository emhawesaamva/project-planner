// OWN-D148 (2026-12-28): restore points carry `archived` without change. `pp export-json` writes every project as it is stored and `pp import-json` puts it back
// (the validator of this build accepts the member and requires it); an export made before migration 0031 has schema version 30 and is refused with the instruction
// to load it with the release that made it and to upgrade afterwards, which is when the migration adds the member. Synthetic data only: the plan fixture.
import type { Db } from 'mongodb';
import { afterAll, describe, expect, it } from 'vitest';
import { loadFixture } from '../../../../fixtures/synthetic/loader.ts';
import { exportDatabase, parseExport, stringifyExport } from '../../cli/backup.ts';
import { runImport } from '../../cli/import.ts';
import { expectedSchemaVersion } from '../../src/db/migrations.ts';
import { makeProject } from '../support/projects.ts';
import { refApp } from '../support/ref.ts';
import { TEST_MONGO_URI, createTestDb, dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
async function load(db: Db, input: string): Promise<{ code: number; out: string; err: string }> {
  const lines = { out: '', err: '' };
  const code = await runImport(['-'], { PP_MONGODB_URI: 'x', PP_MONGODB_DB: 'x' }, {
    open: async () => ({ db, close: async () => undefined }), readStdin: async () => input, platform: 'linux',
    out: (line) => { lines.out += `${line}\n`; }, err: (line) => { lines.err += `${line}\n`; },
  });
  return { code, ...lines };
}

describe('restore points and an archived project (OWN-D148)', () => {
  it('OWN-D148-AC-10 [ops] an export holds archived for every project and an import puts each back as it was, the archived one still out of the plan; an export of schema version 30 (no archived) is refused whole with the way to load it; a project without the member in an export of this version is loaded as it was and named', async () => {
    const source = await createTestDb('archexp');
    const r = await refApp({ db: source });
    await loadFixture(source, { target: 'plan', uri: TEST_MONGO_URI, dbName: source.databaseName, nodeEnv: 'test' });
    const made = await makeProject(r, { key: 'quince-harvest', title: 'Quince Harvest', lifecycle: 'active', startDate: '2026-12-07', sizeDays: 5 });
    const archived = await r.call('POST', '/projects/quince-harvest/archive', { ifMatch: made.version, body: {} });
    expect(archived.status).toBe(200);
    try {
      expect(expectedSchemaVersion()).toBe(31);
      const exported = await exportDatabase(source, { NODE_ENV: 'test' });
      expect(exported.schemaVersion).toBe(31);
      const projects = exported.collections.projects as Json[];
      expect(projects.every((project) => typeof project.archived === 'boolean')).toBe(true);
      expect(projects.filter((project) => project.archived).map((project) => project.key)).toEqual(['quince-harvest']);
      const text = stringifyExport(exported);

      // the import: equal to the export, document by document (the command compares them itself), and the archived project is still out of the plan
      const target = await createTestDb('archimp');
      const loaded = await load(target, text);
      expect(loaded.code, loaded.err).toBe(0);
      expect(loaded.err).toBe('');
      expect(loaded.out).toContain('pp import-json: PASS:');
      expect(await target.collection('projects').findOne({ _id: made.id as never })).toMatchObject({ key: 'quince-harvest', archived: true, version: made.version + 1 });
      expect((await target.collection('projects').find({}).sort({ _id: 1 }).toArray()).map((project) => [project._id, project.archived])).toEqual(projects.map((project) => [project._id, project.archived]));
      const restored = await refApp({ db: target });
      try {
        expect((await restored.call('GET', '/projects/quince-harvest')).status).toBe(404);
        expect((await restored.call('GET', '/projects/quince-harvest', { query: { archived: 'include' } })).body.data).toMatchObject({ archived: true, title: 'Quince Harvest' });
        expect(JSON.stringify((await restored.call('GET', '/plan/projects')).body)).not.toContain('quince-harvest');
        expect(JSON.stringify((await restored.call('GET', '/plan/projects')).body)).toContain('alpha-upgrade');
      } finally {
        await restored.close();
      }

      // an export from before the migration: refused before the database is opened, nothing is made
      const older = parseExport(text);
      older.schemaVersion = 30;
      for (const project of older.collections.projects as Json[]) delete project.archived;
      const empty = await createTestDb('archold');
      const refused = await load(empty, stringifyExport(older));
      expect(refused.code).toBe(1);
      expect(refused.err).toContain('refused: the export has schema version 30 and this build has 31. Check out the release that made the backup (deploy/README.md, "Recovery"), import with it, and upgrade afterwards');
      expect(await empty.listCollections({}, { nameOnly: true }).toArray()).toEqual([]);

      // an export of this version in which a project lacks the member (made by hand): loaded as it was, and the note names the collection and the id, never a text
      const partial = parseExport(text);
      delete (partial.collections.projects as Json[]).find((project) => project.key === 'alpha-upgrade')?.archived;
      const odd = await createTestDb('archodd');
      const noted = await load(odd, stringifyExport(partial));
      expect(noted.code, noted.err).toBe(0);
      expect(noted.err).toMatch(/pp: NOTE: projects holds documents that today's validator would refuse \(prj_[0-9A-Z]{26}\); they are loaded as they were/);
      expect(noted.err).not.toContain('Alpha');
    } finally {
      await r.close();
    }
  }, 180_000);
});
