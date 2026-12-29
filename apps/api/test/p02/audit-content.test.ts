import { spawnSync } from 'node:child_process';
import { systemPrincipal } from '../../src/services/system-context.ts';
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs, createTestDb, TEST_MONGO_URI } from '../support/testdb.ts';
import { auditContent } from '../../src/services/audit-content.ts';

afterAll(dropTestDbs);

const root = new URL('../../../../', import.meta.url).pathname;
const join = (...parts: string[]): string => parts.join('');

describe('audit:content', () => {
  it('P02-AC-11 [unit] pp audit:content prints per-collection finding counts and no text', async () => {
    const db = await createTestDb('audit');
    const ssn = join('123', '-45-', '6789');
    const token = join('pp', '_', 'z'.repeat(40));
    await db.collection('groups').insertMany([
      { _id: 'grp_1' as never, name: 'Clean', description: 'nothing to see' },
      { _id: 'grp_2' as never, name: 'Bad', description: `contains ${ssn}` },
      { _id: 'grp_3' as never, name: 'Bad too', description: `also ${ssn} and ${token}` },
    ]);
    await db.collection('people').insertOne({ _id: 'per_1' as never, name: 'Pat', aliases: ['ok', `alias ${ssn}`], team: 'Born 1990-05-17' });
    await db.collection('events').insertOne({ _id: 'evt_1' as never, name: 'Fine' });

    const result = await auditContent(systemPrincipal('cli').access, db);
    expect(result.findings).toEqual([
      { collection: 'groups', field: 'description', rule: 'pp_token', count: 1 },
      { collection: 'groups', field: 'description', rule: 'ssn_shaped', count: 2 },
      { collection: 'people', field: 'aliases.[]', rule: 'ssn_shaped', count: 1 },
      { collection: 'people', field: 'team', rule: 'possible_dob', count: 1 },
    ]);
    expect(result.scanned).toEqual(expect.arrayContaining([{ collection: 'groups', documents: 3 }, { collection: 'people', documents: 1 }, { collection: 'events', documents: 1 }]));

    // the CLI, run for real against that database: counts per collection and field, no matched text, no ids, no secrets
    const run = spawnSync(process.execPath, ['--import', 'tsx', 'tools/audit-content.ts'], {
      cwd: root,
      encoding: 'utf8',
      env: { PATH: process.env.PATH ?? '', PP_MONGODB_URI: TEST_MONGO_URI, PP_MONGODB_DB: db.databaseName },
    });
    expect(run.status, run.stderr).toBe(0);
    const lines = run.stdout.trim().split('\n');
    expect(lines).toEqual([
      'audit:content groups.description pp_token=1',
      'audit:content groups.description ssn_shaped=2',
      'audit:content people.aliases.[] ssn_shaped=1',
      'audit:content people.team possible_dob=1',
      expect.stringMatching(/^audit:content scanned \d+ collections, 5 documents: 5 findings$/),
    ]);
    for (const secret of [ssn, token, '1990-05-17', 'grp_2', 'Bad too', 'alias ']) {
      expect(run.stdout + run.stderr, secret).not.toContain(secret);
    }
  }, 30_000);
});
