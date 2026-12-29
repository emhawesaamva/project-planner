import { spawnSync } from 'node:child_process';
import { MongoClient } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { ulidFor } from '@pp/schema';
import { PREDICATES } from '../../coverage-predicates.ts';
import { loadedFixture } from '../loaded.ts';

const root = new URL('../../../../', import.meta.url).pathname;

describe('fixture slice of P2', () => {
  it('P02-AC-21 [unit] pnpm seed loads users, settings, people, goals, groups, events in at most 2 s and the coverage test passes FX-10 and FX-28', async () => {
    const { data, counts, loadMs } = await loadedFixture();
    expect(loadMs).toBeLessThan(2000);
    // P3 extends the slice: its projects, attachments and the two windows that name projects (counts asserted by P03-AC-25)
    expect(counts).toMatchObject({ settings: 1, people: 7, goals: 4, groups: 2 });

    // users: the two reserved ones (the five-user table of QA-005 is R4-ACCOUNTS)
    expect(data.users?.map((user) => user._id)).toEqual(['usr_owner', 'usr_system']);
    // settings: QA-206
    expect(data.settings?.[0]).toMatchObject({ horizonNotes: [{ month: '2027-10', note: 'Not yet planned' }], jiraBaseUrl: 'https://jira.example.test', staleDaysDefault: 30, loadBands: [0.75, 0.9, 1.1, 1.3, 1.5] });
    // people in the stated order, with deterministic ids
    const people = data.people ?? [];
    expect(people.map((person) => person.name).sort()).toEqual(['Avery', 'Blake', 'Casey', 'Devon', 'New Hire', 'Quinn', 'Riley']);
    const idOf = (name: string) => people.find((person) => person.name === name)?._id;
    expect(data.settings?.[0]?.peopleOrder).toEqual(['Avery', 'Blake', 'Casey', 'Devon'].map(idOf));
    expect(idOf('Avery')).toBe(ulidFor('per', 'avery', 0));
    expect(idOf('New Hire')).toBe(ulidFor('per', 'new-hire', 0));
    expect(people.find((person) => person.name === 'New Hire')?.kind).toBe('placeholder');
    // goals with the palette colours, groups, the two windows loadable at P2
    expect((data.goals ?? []).map((goal) => [goal.name, goal.color, goal.sortOrder])).toEqual(
      expect.arrayContaining([['Security first', '#2A78D6', 0], ['Member experience', '#EB6834', 1], ['Operational efficiency', '#1BAF7A', 2], ['Platform health', '#EDA100', 3]]),
    );
    expect((data.groups ?? []).map((group) => group.name).sort()).toEqual(['Data services', 'Platform renewal']);
    expect((data.events ?? []).map((event) => event.name).sort()).toEqual(expect.arrayContaining(['Presidents Day', 'Year-end change freeze']));
    // every write was a change set on channel system, with audit: as usr_system, except the staged re-plan (R1-BASE: the owner user)
    expect((data.changeSets ?? []).every((changeSet) => (changeSet.actor as { userId: string }).userId === (changeSet.reason === 'Re-plan after vendor slip' ? 'usr_owner' : 'usr_system') && changeSet.channel === 'system')).toBe(true);
    expect((data.changeSets ?? []).length).toBeGreaterThanOrEqual(5);
    expect((data.auditLog ?? []).length).toBeGreaterThanOrEqual(15);

    // the coverage predicates of this slice pass on the stored data, and fail when the feature is removed
    for (const name of ['fx10', 'fx28']) {
      expect(PREDICATES[name]?.(data), name).toBe(true);
    }
    expect(PREDICATES.fx28?.({ ...data, people: people.filter((person) => person.name !== 'Devon') })).toBe(false);
    expect(PREDICATES.fx10?.({ ...data, events: [] })).toBe(false);

    // `pnpm seed --reset` runs against a throw-away database, loads the same counts, and a second load is refused
    const dbName = `pp_test_seed_${Date.now().toString(36)}`;
    const env = { PATH: process.env.PATH ?? '', NODE_ENV: 'test', PP_MONGODB_URI: process.env.PP_TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true', PP_MONGODB_DB: dbName };
    try {
      const seeded = spawnSync(process.execPath, ['--import', 'tsx', 'tools/seed.ts', '--reset'], { cwd: root, encoding: 'utf8', env });
      expect(seeded.status, seeded.stderr).toBe(0);
      expect(seeded.stdout).toContain('seed: loaded');
      expect(seeded.stdout).toContain('"people":7');
      expect(seeded.stdout).not.toMatch(/Avery|jira\.example/);
      const again = spawnSync(process.execPath, ['--import', 'tsx', 'tools/seed.ts'], { cwd: root, encoding: 'utf8', env });
      expect(again.status).not.toBe(0);
    } finally {
      const client = await new MongoClient(env.PP_MONGODB_URI).connect();
      await client.db(dbName).dropDatabase();
      await client.close();
    }
  }, 60_000);
});
