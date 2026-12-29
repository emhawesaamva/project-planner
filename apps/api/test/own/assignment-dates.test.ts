// OWN-D128 (2026-12-26): an assignment has no dates; a person is on a project once. Synthetic data only.
import { afterAll, describe, expect, it } from 'vitest';
import { startHarness } from '../p12/harness.ts';
import { makeProject } from '../support/projects.ts';
import { refApp } from '../support/ref.ts';
import { dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const REASON = 'OWN-D128 test.';
const ok = async (answer: Promise<{ status: number; body: Json }>): Promise<Json> => {
  const got = await answer;
  expect(got.status, JSON.stringify(got.body)).toBeLessThan(300);
  return got.body;
};

describe('OWN-D128 requests that still send from or to', () => {
  it('OWN-D128-AC-03 [api] assignments.create, upsert and update, changes.apply and changes.preview answer 422 unrecognized_keys naming the field and write nothing; no read of an assignment returns it', async () => {
    const r = await refApp({ label: 'own128api' });
    try {
      const p = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2027-01-04', sizeDays: 5 });
      const person = async (name: string): Promise<string> => (await ok(r.call('POST', '/people', { body: { name, kind: 'team' } }))).data.id;
      const [avery, blake] = [await person('Avery'), await person('Blake')];
      const made = (await ok(r.call('POST', `/projects/${p.key}/assignments`, { body: { personId: avery, allocationPercent: 50 } }))).data;
      const sets = await r.db.collection('changeSets').countDocuments({});
      for (const field of ['from', 'to']) {
        for (const value of ['2027-02-01', null]) {
          const create = { op: 'create', entity: 'assignments', data: { projectId: p.id, personId: blake, [field]: value } };
          const update = { op: 'update', entity: 'assignments', id: made.id, expectedVersion: made.version, data: { [field]: value } };
          const answers = [
            await r.call('POST', `/projects/${p.key}/assignments`, { body: { personId: blake, [field]: value } }),
            await r.call('PUT', `/projects/${p.key}/assignments`, { body: { personId: avery, [field]: value } }),
            await r.call('PATCH', `/assignments/${made.id}`, { ifMatch: made.version, body: { [field]: value } }),
            await r.call('POST', '/changes', { body: { operations: [create], reason: REASON } }),
            await r.call('POST', '/changes', { body: { operations: [update], reason: REASON } }),
          ];
          for (const answer of answers) {
            expect(answer.status, JSON.stringify(answer.body)).toBe(422);
            expect(answer.body.errors).toEqual([expect.objectContaining({ code: 'unrecognized_keys', path: expect.stringMatching(new RegExp(`/${field}$`)) })]);
          }
          expect(JSON.stringify((await r.call('POST', '/changes/preview', { body: { operations: [create], reason: REASON } })).body)).toContain('unrecognized_keys');
        }
      }
      expect(await r.db.collection('changeSets').countDocuments({})).toBe(sets);
      const rows: Json[] = [
        (await ok(r.call('GET', `/assignments/${made.id}`))).data,
        ...(await ok(r.call('GET', `/projects/${p.key}/assignments`))).data,
        ...(await ok(r.call('GET', '/assignments'))).data,
        ...(await ok(r.call('GET', `/plan/projects/${p.key}`))).data.people,
        ...(await ok(r.call('GET', `/plan/sizing/${p.key}`))).data.assignments,
        ...(await ok(r.call('GET', '/plan/projects'))).data.flatMap((row: Json) => row.people ?? []),
      ];
      expect(rows.length).toBeGreaterThanOrEqual(5);
      for (const row of rows) { expect(row).not.toHaveProperty('from'); expect(row).not.toHaveProperty('to'); }
      const stored = await r.db.collection('assignments').findOne({ _id: made.id });
      expect(Object.keys(stored ?? {})).not.toEqual(expect.arrayContaining(['from']));
      expect((await ok(r.call('GET', `/plan/projects/${p.key}`))).data.people[0].effectivePeriod).toMatchObject({ from: '2027-01-04' }); // the project's own days stay
    } finally {
      await r.close();
    }
  });

  it('OWN-D128-AC-04 [api] a person is on a project once; a pair from before counts as it did and can be edited, deleted and undone, and upsert does not choose between the two', async () => {
    const r = await refApp({ label: 'own128pair' });
    try {
      const p = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2027-01-04', sizeDays: 10 });
      const person = async (name: string): Promise<string> => (await ok(r.call('POST', '/people', { body: { name, kind: 'team' } }))).data.id;
      const [avery, blake] = [await person('Avery'), await person('Blake')];
      const url = `/projects/${p.key}/assignments`;
      const first = (await ok(r.call('POST', url, { body: { personId: avery, allocationPercent: 50 } }))).data;
      const other = (await ok(r.call('POST', url, { body: { personId: blake, allocationPercent: 25 } }))).data;
      const refusals = [
        await r.call('POST', url, { body: { personId: avery, allocationPercent: 10 } }),
        await r.call('PATCH', `/assignments/${other.id}`, { ifMatch: other.version, body: { personId: avery } }),
        await r.call('POST', '/changes', { body: { reason: REASON, operations: [{ op: 'create', entity: 'assignments', data: { projectId: p.id, personId: avery } }] } }),
      ];
      for (const answer of refusals) {
        expect(answer.status, JSON.stringify(answer.body)).toBe(422);
        expect(answer.body.errors.map((error: Json) => error.code)).toEqual(['assignment.person_duplicate']);
      }

      // the pair as a plan from before holds it
      await r.db.collection('assignments').updateOne({ _id: other.id }, { $set: { personId: avery } });
      const rate = async (): Promise<number> => (await ok(r.call('GET', `/plan/projects/${p.key}`))).data.schedule.ratePerDay;
      expect(await rate()).toBeCloseTo(0.75, 9);
      const both = await r.call('PUT', url, { body: { personId: avery, allocationPercent: 60 } });
      expect(both.status).toBe(422);
      expect(both.body.errors).toEqual([expect.objectContaining({ code: 'assignment.person_duplicate', path: '/personId' })]);
      const edited = await ok(r.call('PATCH', `/assignments/${other.id}`, { ifMatch: other.version, body: { allocationPercent: 30 } }));
      expect(await rate()).toBeCloseTo(0.8, 9);
      await ok(r.call('POST', `/changes/${edited.changeSetId}/undo`, { body: {} }));
      expect(await rate()).toBeCloseTo(0.75, 9);
      const now = (await ok(r.call('GET', `/assignments/${other.id}`))).data;
      await ok(r.call('DELETE', `/assignments/${other.id}`, { ifMatch: now.version }));
      expect((await ok(r.call('PUT', url, { body: { personId: avery, allocationPercent: 60 } }))).data).toMatchObject({ id: first.id, allocationPercent: 60 });
    } finally {
      await r.close();
    }
  });

  it('OWN-D128-AC-05 [mcp] set_assignment and apply_changes refuse from and to; set_assignment has no such argument; its dry run and its write find the person\'s assignment', async () => {
    const h = await startHarness('own128mcp');
    try {
      const client = await h.connect();
      const project = (await h.db.collection('projects').findOne({ key: 'alpha-upgrade' })) as unknown as Json;
      const avery = (await h.db.collection('people').findOne({ name: 'Avery' })) as unknown as Json;
      const row = async (): Promise<Json[]> => (await h.db.collection('assignments').find({ projectId: project._id, personId: avery._id }).toArray()) as unknown as Json[];
      const [own] = await row();
      const calls: [string, Json][] = [
        ['set_assignment', { projectRef: 'alpha-upgrade', personId: 'Avery', allocationPercent: 40, from: '2027-02-01', reason: REASON }],
        ['set_assignment', { projectRef: 'alpha-upgrade', personId: 'Avery', allocationPercent: 40, to: null, reason: REASON }],
        ['apply_changes', { operations: [{ op: 'update', entity: 'assignments', id: own?._id, expectedVersion: own?.version, data: { to: '2027-02-01' } }], reason: REASON }],
      ];
      for (const [name, args] of calls) {
        const answer = await client.callTool({ name, arguments: args });
        expect(answer.isError, name).toBe(true);
        expect(answer.structuredContent, name).toMatchObject({ code: 'validation', errors: [{ code: 'unrecognized_keys', path: expect.stringMatching(/(from|to)$/) }] });
      }
      const tool = (await client.listTools()).tools.find((entry) => entry.name === 'set_assignment');
      expect(Object.keys((tool?.inputSchema as Json).properties)).not.toEqual(expect.arrayContaining(['from']));
      expect(tool?.description).toContain('It has no dates');
      const dry = await client.callTool({ name: 'set_assignment', arguments: { projectRef: 'alpha-upgrade', personId: 'Avery', allocationPercent: 40, reason: REASON, dryRun: true } });
      expect(dry.isError, JSON.stringify(dry.structuredContent)).toBeFalsy();
      expect((dry.structuredContent as Json).data.impact.finishChanges.length).toBeGreaterThan(0);
      await client.callTool({ name: 'set_assignment', arguments: { projectRef: 'alpha-upgrade', personId: 'Avery', allocationPercent: 40, reason: REASON } });
      expect(await row()).toMatchObject([{ _id: own?._id, allocationPercent: 40 }]);
    } finally {
      await h.close();
    }
  });
});
