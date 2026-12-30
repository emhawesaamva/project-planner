// OWN-D122 (2026-12-26): the person kinds consultant and stakeholder through REST, the change-set core and MCP. Synthetic data only.
import { afterAll, describe, expect, it } from 'vitest';
import { startHarness } from '../p12/harness.ts';
import { makeProject } from '../support/projects.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { dropTestDbs } from '../support/testdb.ts';

afterAll(dropTestDbs);

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const ROWS = [{ from: null, percent: 80, note: null }];
const ok = async (answer: Promise<{ status: number; body: Json }>): Promise<Json> => {
  const got = await answer;
  expect(got.status, JSON.stringify(got.body)).toBeLessThan(300);
  return got.body;
};
const person = async (r: Ref, name: string, kind: string, capacity: Json[] = kind === 'stakeholder' ? [] : ROWS): Promise<Json> => (await ok(r.call('POST', '/people', { body: { name, kind, capacity } }))).data;
const stored = async (r: Ref, id: string): Promise<Json> => (await r.db.collection('people').findOne({ _id: id as never })) as unknown as Json;
const codes = (list: { code: string }[] | undefined): string[] => (list ?? []).map((item) => item.code);
const schedule = async (r: Ref, key: string): Promise<Json> => (await ok(r.call('GET', `/plan/projects/${key}`))).data.schedule;
const load = async (r: Ref, query: Record<string, string> = {}): Promise<Json> => (await ok(r.call('GET', '/plan/load', { query }))).data;

describe('OWN-D122 the person kinds consultant and stakeholder', () => {
  it('OWN-D122-AC-05 [api] every capacity write for a stakeholder answers 422 person.stakeholder_capacity and writes nothing; the kind external answers 422', async () => {
    const r = await refApp({ label: 'own122cap' });
    try {
      const sam = await person(r, 'Sam', 'stakeholder');
      const taylor = await person(r, 'Taylor', 'team');
      const sets = await r.db.collection('changeSets').countDocuments({});
      const capacity = [{ percent: 50 }];
      const operation = (id: string, version: number, data: Json) => ({ body: { reason: 'OWN-D122 test.', operations: [{ op: 'update', entity: 'people', id, expectedVersion: version, data }] } });
      const answers = {
        create: await r.call('POST', '/people', { body: { name: 'Riley', kind: 'stakeholder', capacity } }),
        update: await r.call('PATCH', `/people/${sam.id}`, { ifMatch: sam.version, body: { capacity } }),
        both: await r.call('PATCH', `/people/${taylor.id}`, { ifMatch: taylor.version, body: { kind: 'stakeholder', capacity } }),
        replace: await r.call('PUT', `/people/${sam.id}/capacity`, { ifMatch: sam.version, body: { capacity } }),
        set: await r.call('PUT', `/people/${sam.id}/capacity/2027-01-04`, { body: { percent: 50 } }),
        apply: await r.call('POST', '/changes', operation(sam.id, sam.version, { capacity: ROWS })),
      };
      for (const [name, answer] of Object.entries(answers)) {
        expect(answer.status, `${name}: ${JSON.stringify(answer.body)}`).toBe(422);
        expect(codes(answer.body.errors), name).toEqual(['person.stakeholder_capacity']);
      }
      expect(JSON.stringify((await r.call('POST', '/changes/preview', operation(sam.id, sam.version, { capacity: ROWS }))).body)).toContain('person.stakeholder_capacity');
      for (const answer of [
        await r.call('POST', '/people', { body: { name: 'Riley', kind: 'external' } }),
        await r.call('PATCH', `/people/${taylor.id}`, { ifMatch: taylor.version, body: { kind: 'external' } }),
        await r.call('GET', '/plan/load', { query: { kinds: 'external' } }),
      ]) expect(answer.status).toBe(422);
      expect(await r.db.collection('changeSets').countDocuments({})).toBe(sets);
      expect(await stored(r, sam.id)).toMatchObject({ capacity: [], version: sam.version });
      expect((await ok(r.call('PATCH', `/people/${sam.id}`, { ifMatch: sam.version, body: { team: 'Finance', capacity: [] } }))).data).toMatchObject({ team: 'Finance', capacity: [] }); // an empty list is no capacity
    } finally {
      await r.close();
    }
  });

  it('OWN-D122-AC-06 [api] the preview of a change to stakeholder and back lists the End dates and load cells that move; the applied change removes the rows and warns, and one undo restores kind and rows', async () => {
    const r = await refApp({ label: 'own122kind' });
    try {
      const avery = await person(r, 'Avery', 'team');
      const casey = await person(r, 'Casey', 'consultant');
      const both = await makeProject(r, { type: 'work', title: 'Both', lifecycle: 'active', startDate: '2027-01-04', sizeDays: 20 });
      const alone = await makeProject(r, { type: 'work', title: 'Alone', lifecycle: 'active', startDate: '2027-01-04', sizeDays: 5 });
      for (const [key, id, pct] of [[both.key, avery.id, 50], [both.key, casey.id, 50], [alone.key, casey.id, 50]] as const) {
        expect((await ok(r.call('POST', `/projects/${key}/assignments`, { body: { personId: id, allocationPercent: pct } }))).warnings ?? []).toEqual([]); // a consultant is assigned like a team member
      }
      const people = async () => ((await ok(r.call('GET', '/plan/summary'))).data.counts.people as Json);
      expect(await people()).toMatchObject({ team: 2 });
      const before = { both: await schedule(r, both.key), alone: await schedule(r, alone.key), load: await load(r) };
      expect(before.load.rows.map((row: Json) => row.personId).sort()).toEqual([avery.id, casey.id].sort());
      expect((await load(r, { kinds: 'consultant' })).rows.map((row: Json) => row.personId)).toEqual([casey.id]);

      const change = async (kind: string) => {
        const now = await stored(r, casey.id);
        const body = { reason: 'OWN-D122 test.', operations: [{ op: 'update', entity: 'people', id: casey.id, expectedVersion: now.version, data: { kind } }] };
        const preview = (await ok(r.call('POST', '/changes/preview', { body }))).data;
        return { body, preview };
      };
      const to = await change('stakeholder');
      expect(to.preview.impact.finishChanges.map((c: Json) => c.projectKey).sort()).toEqual([alone.key, both.key].sort());
      expect(to.preview.impact.finishChanges.find((c: Json) => c.projectKey === both.key).before).toBe(before.both.finish);
      expect(to.preview.impact.load.changedCells.some((cell: Json) => cell.personId === casey.id && cell.after === 0)).toBe(true);
      expect(codes(to.preview.warnings)).toEqual(['person.stakeholder_assigned']); // owner 2026-12-30: nothing warns that the capacity goes; the End dates that move are listed above
      expect(await stored(r, casey.id)).toMatchObject({ kind: 'consultant', capacity: ROWS });

      const applied = await ok(r.call('POST', '/changes', { body: { ...to.body, previewHash: to.preview.previewHash } }));
      const changeSetId = (applied.data.changeSetId ?? applied.changeSetId) as string;
      expect(await stored(r, casey.id)).toMatchObject({ kind: 'stakeholder', capacity: [] });
      expect((await schedule(r, both.key)).finish).toBe(to.preview.impact.finishChanges.find((c: Json) => c.projectKey === both.key).after);
      expect(await schedule(r, alone.key)).toMatchObject({ state: 'unscheduled', missing: ['allocation'] });
      const after = await load(r);
      expect(after.rows.map((row: Json) => row.personId)).toEqual([avery.id]);
      expect(after.unownedProjectIds).toEqual([alone.id]);
      expect(((await ok(r.call('GET', '/plan/projects', { query: { person: 'none' } }))).data as Json[]).map((row) => row.key)).toEqual([alone.key]);
      expect(await people()).toMatchObject({ team: 1 });
      const page = (await ok(r.call('GET', `/plan/projects/${both.key}`))).data;
      expect(page.people.map((row: Json) => [row.name, row.kind, row.allocationPercent])).toEqual([['Avery', 'team', 50], ['Casey', 'stakeholder', 50]]); // still listed, with the stored allocation
      expect((await ok(r.call('GET', `/plan/people/${casey.id}`))).data.load.allocated).toEqual([]);

      const back = await change('team');
      expect(back.preview.impact.finishChanges.map((c: Json) => c.projectKey).sort()).toEqual([alone.key, both.key].sort());
      expect(codes(back.preview.warnings)).not.toContain('person.stakeholder_assigned');

      await ok(r.call('POST', `/changes/${changeSetId}/undo`, { body: {} }));
      expect(await stored(r, casey.id)).toMatchObject({ kind: 'consultant', capacity: ROWS });
      expect({ both: await schedule(r, both.key), alone: await schedule(r, alone.key) }).toEqual({ both: before.both, alone: before.alone });
      await ok(r.call('POST', `/changes/${changeSetId}/redo`, { body: {} }));
      expect(await stored(r, casey.id)).toMatchObject({ kind: 'stakeholder', capacity: [] });
    } finally {
      await r.close();
    }
  });

  it('OWN-D151-AC-02 [api] a stakeholder is put on a project and their allocation is changed with no warning on any write or preview; no End date moves, they have no load, and plan health does not name them', async () => {
    const r = await refApp({ label: 'own151quiet' });
    try {
      const sam = await person(r, 'Sam', 'stakeholder');
      const riley = await person(r, 'Riley', 'stakeholder');
      const taylor = await person(r, 'Taylor', 'team');
      const p = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2027-01-04', sizeDays: 5 });
      await ok(r.call('POST', `/projects/${p.key}/assignments`, { body: { personId: taylor.id, allocationPercent: 50 } }));
      const before = { schedule: await schedule(r, p.key), load: await load(r), health: (await ok(r.call('GET', '/plan/health'))).data };
      expect(before.schedule.state).toBe('scheduled');
      const quiet = (answer: Json, what: string): void => {
        expect(answer.warnings ?? [], what).toEqual([]);
        expect(JSON.stringify(answer), what).not.toContain('stakeholder');
      };
      // the preview of each write first: no warning, no End date, no load cell
      const preview = async (operation: Json, what: string): Promise<void> => {
        const dry = (await ok(r.call('POST', '/changes/preview', { body: { operations: [operation] } }))).data;
        expect(dry.warnings, what).toEqual([]);
        expect(dry.impact.finishChanges, what).toEqual([]);
        expect(dry.impact.load.changedCells, what).toEqual([]);
        expect(JSON.stringify(dry), what).not.toContain('person_stakeholder');
      };
      await preview({ op: 'create', entity: 'assignments', data: { projectId: p.id, personId: sam.id } }, 'preview: on the project');
      await preview({ op: 'create', entity: 'assignments', data: { projectId: p.id, personId: sam.id, allocationPercent: 100 } }, 'preview: with an allocation');
      // without an allocation, a role, an allocation, another allocation, the allocation cleared
      const made = await ok(r.call('POST', `/projects/${p.key}/assignments`, { body: { personId: sam.id } }));
      quiet(made, 'create');
      const role = await ok(r.call('PATCH', `/assignments/${made.data.id}`, { ifMatch: made.data.version, body: { role: 'Sponsor' } }));
      quiet(role, 'role');
      await preview({ op: 'update', entity: 'assignments', id: made.data.id, expectedVersion: role.data.version, data: { allocationPercent: 30 } }, 'preview: an allocation set');
      const allocated = await ok(r.call('PATCH', `/assignments/${made.data.id}`, { ifMatch: role.data.version, body: { allocationPercent: 30 } }));
      quiet(allocated, 'allocation set');
      expect(allocated.data.allocationPercent).toBe(30);
      const more = await ok(r.call('PUT', `/projects/${p.key}/assignments`, { body: { personId: sam.id, allocationPercent: 100 } }));
      quiet(more, 'allocation changed by upsert');
      expect(more.data.allocationPercent).toBe(100);
      quiet(await ok(r.call('PATCH', `/assignments/${made.data.id}`, { ifMatch: more.data.version, body: { allocationPercent: null } })), 'allocation cleared');
      // created with an allocation, and through the change-set core
      quiet(await ok(r.call('POST', `/projects/${p.key}/assignments`, { body: { personId: riley.id, allocationPercent: 80 } })), 'create with an allocation');
      const q = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2027-01-04', sizeDays: 5 });
      const applied = await ok(r.call('POST', '/changes', { body: { reason: 'OWN-D151 test.', operations: [{ op: 'create', entity: 'assignments', data: { projectId: q.id, personId: riley.id, allocationPercent: 100 } }] } }));
      quiet(applied, 'changes.apply');
      // nothing moved: the End date, everyone's load, and what plan health says of the first project
      expect(await schedule(r, p.key)).toEqual(before.schedule);
      expect(await schedule(r, q.key)).toMatchObject({ state: 'unscheduled', missing: ['allocation'] }); // only a stakeholder is on it
      const after = await load(r);
      expect(after.rows).toEqual(before.load.rows);
      expect(after.rows.map((row: Json) => row.personId)).toEqual([taylor.id]);
      expect(after.team).toEqual(before.load.team);
      const health = JSON.stringify((await ok(r.call('GET', '/plan/health'))).data);
      expect(health).not.toContain('person_stakeholder');
      expect(health).not.toContain(sam.id);
      expect(health).not.toContain(riley.id);
    } finally {
      await r.close();
    }
  });

  it('OWN-D122-AC-07 [mcp] set_capacity for a stakeholder is refused, as a dry run too; set_assignment of one raises no warning (OWN-D151-AC-03) and moves no End date; list_people names the kinds', async () => {
    const h = await startHarness('own122mcp');
    try {
      const client = await h.connect();
      const reason = 'OWN-D122 test.';
      for (const dryRun of [true, false]) {
        const answer = await client.callTool({ name: 'set_capacity', arguments: { personId: 'Riley', from: 'start', percent: 50, reason, dryRun } });
        expect(JSON.stringify(answer.structuredContent), String(dryRun)).toContain('person.stakeholder_capacity');
      }
      expect(await h.db.collection('people').findOne({ name: 'Riley' })).toMatchObject({ kind: 'stakeholder', capacity: [] });
      const dry = (await client.callTool({ name: 'set_assignment', arguments: { projectRef: 'alpha-upgrade', personId: 'Riley', allocationPercent: 100, reason, dryRun: true } })).structuredContent as Json;
      expect(dry.data.warnings).toEqual([]); // OWN-D151 (before, OWN-D122: assignment.person_stakeholder)
      expect(dry.data.impact.finishChanges).toEqual([]);
      expect(dry.data.impact.load.changedCells).toEqual([]);
      const real = await client.callTool({ name: 'set_assignment', arguments: { projectRef: 'alpha-upgrade', personId: 'Riley', allocationPercent: 100, reason } });
      expect(real.isError ?? false).toBe(false);
      expect((real.structuredContent as Json).warnings ?? []).toEqual([]);
      expect(JSON.stringify(real)).not.toContain('person_stakeholder');
      expect(JSON.stringify(real).toLowerCase()).not.toContain('warning: ');
      const changed = await client.callTool({ name: 'set_assignment', arguments: { projectRef: 'alpha-upgrade', personId: 'Riley', allocationPercent: 40, reason } });
      expect((changed.structuredContent as Json).warnings ?? []).toEqual([]);
      expect(JSON.stringify(changed)).not.toContain('person_stakeholder');
      const guide = JSON.stringify(await client.callTool({ name: 'get_guide', arguments: {} }));
      expect(guide).not.toContain('person_stakeholder');
      expect(guide).toContain('A stakeholder has no capacity: assigning one is expected, raises no warning and counts for nothing');
      const listed = (await client.callTool({ name: 'list_people', arguments: { kind: ['consultant'] } })).structuredContent as Json;
      expect(listed.data.map((row: Json) => row.name)).toEqual(['Quinn']);
      expect((await client.callTool({ name: 'list_people', arguments: { kind: ['external'] } })).isError).toBe(true);
    } finally {
      await h.close();
    }
  });
});
