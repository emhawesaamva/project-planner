// OWN-D73 and OWN-D74 (2026-12-22): the person kind `project-manager` and the over-allocation limit of 110 % through the REST surface and the change-set core.
// An event carries its allocations on every one of its days, so two events over whole months give exact percentages. Synthetic data only.
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';

afterAll(dropTestDbs);

const REASON = 'A project manager for a test.';
type Row = { personId: string; kind: string; allocated: number[]; band: string[]; over: boolean[]; qBand: string[]; qOver: boolean[]; overMonths: string[]; cell: string[] };

async function person(r: Ref, name: string, kind: string): Promise<{ id: string; version: number }> {
  const made = await r.call('POST', '/people', { body: { name, kind, capacity: [{ from: '2026-12-01', percent: 100 }] } });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  expect(made.body.data.kind).toBe(kind);
  return made.body.data;
}
/** Two events over January and February 2027 that load the person at `first` + `second`, and a work project that needs the person for its End date. */
async function loaded(r: Ref, personId: string, first: number, second: number) {
  const dates = { type: 'event', startDate: '2027-01-01', finishDate: '2027-02-28' };
  const made = [await makeProject(r, dates), await makeProject(r, dates), await makeProject(r, { type: 'work', startDate: '2027-03-01', sizeDays: 12 })];
  for (const [index, percent] of [first, second, 50].entries()) {
    const set = await r.call('POST', `/projects/${made[index]?.key}/assignments`, { body: { personId, allocationPercent: percent } });
    expect(set.status, JSON.stringify(set.body)).toBe(201);
    expect(set.body.warnings ?? []).toEqual([]);
  }
  return made;
}
const reads = async (r: Ref) => ({
  load: (await r.call('GET', '/plan/load')).body.data as { rows: Row[]; overAllocated: string[]; team: number[]; teamAvailableDays: number[]; teamQ: number[]; contributions: unknown[] },
  notes: JSON.stringify((await r.call('GET', '/plan/schedule-notes')).body.data),
  health: (await r.call('GET', '/plan/health')).body.data.checks.find((c: { id: string }) => c.id === 'load') as { label: string; status: string },
  summary: (await r.call('GET', '/plan/summary')).body.data as { overAllocated: { people: number; months: number }; load: { overAllocatedPeople: unknown[] } },
  projects: ((await r.call('GET', '/plan/projects')).body.data as { key: string; schedule: unknown }[]).map((p) => [p.key, p.schedule]),
});

describe('the person kind project-manager (OWN-D73)', () => {
  it('OWN-D73 [api] create, update, read and filter by the kind; an unknown kind is 422', async () => {
    const r = await refApp({ label: 'own73crud' });
    try {
      const manager = await person(r, 'Morgan', 'project-manager');
      const member = await person(r, 'Taylor', 'team');
      expect((await r.call('GET', `/people/${manager.id}`)).body.data.kind).toBe('project-manager');
      const listed = await r.call('GET', '/people', { query: { kind: 'project-manager' } });
      expect(listed.body.data.map((p: { name: string }) => p.name)).toEqual(['Morgan']);
      const changed = await r.call('PATCH', `/people/${member.id}`, { ifMatch: member.version, body: { kind: 'project-manager' } });
      expect(changed.status, JSON.stringify(changed.body)).toBe(200);
      expect(changed.body.data.kind).toBe('project-manager');
      for (const kind of ['manager', 'project_manager', 'Project manager']) {
        expect((await r.call('POST', '/people', { body: { name: 'Casey', kind } })).status, kind).toBe(422);
        expect((await r.call('PATCH', `/people/${manager.id}`, { ifMatch: manager.version, body: { kind } })).status, kind).toBe(422);
      }
      expect((await r.call('GET', '/plan/load', { query: { kinds: 'manager' } })).status).toBe(422);
    } finally {
      await r.close();
    }
  });

  it('OWN-D73 [api] changes.preview and changes.apply turn an over-allocated team member into a project manager: no End date and no figure moves, every cell is light, and no over-allocation is left in the load, the notes, the health or the summary; undo restores it', async () => {
    const r = await refApp({ label: 'own73load' });
    try {
      const morgan = await person(r, 'Morgan', 'team');
      await loaded(r, morgan.id, 100, 60);
      const before = await reads(r);
      const rowOf = (data: { rows: Row[] }) => data.rows.find((row) => row.personId === morgan.id) as Row;
      expect(rowOf(before.load)).toMatchObject({ overMonths: ['2027-01', '2027-02'] });
      expect(before.load.overAllocated).toEqual([morgan.id]);
      expect(before.notes).toContain('Morgan is allocated over 110% in Jan 27, Feb 27 (peak 160%)');
      expect(before.health).toMatchObject({ label: 'Allocation within 110%', status: 'fail' });
      expect(before.summary.overAllocated).toEqual({ people: 1, months: 2 });

      const operations = [{ op: 'update', entity: 'people', id: morgan.id, expectedVersion: morgan.version, data: { kind: 'project-manager' } }];
      const preview = await r.call('POST', '/changes/preview', { token: true, body: { reason: REASON, operations } });
      expect(preview.status, JSON.stringify(preview.body)).toBe(200);
      expect(preview.body.data.impact.finishChanges).toEqual([]);
      // owner 2026-12-30: no figure moves, and the months in which the person stops being flagged are listed
      expect(preview.body.data.impact.load).toMatchObject({ overAllocatedBefore: [morgan.id], overAllocatedAfter: [] });
      expect(preview.body.data.impact.load.changedCells.map((c: { ym: string; before: number; after: number; delta: number; overBefore: boolean; overAfter: boolean }) => [c.ym, c.before, c.after, c.delta, c.overBefore, c.overAfter])).toEqual([['2027-01', 160, 160, 0, true, false], ['2027-02', 160, 160, 0, true, false]]);
      const applied = await r.call('POST', '/changes', { token: true, body: { reason: REASON, operations, previewHash: preview.body.data.previewHash } });
      expect(applied.status, JSON.stringify(applied.body)).toBeLessThan(300);

      const after = await reads(r);
      const row = rowOf(after.load); // shown with no filter
      expect(row.kind).toBe('project-manager');
      expect(new Set([...row.band, ...row.qBand])).toEqual(new Set(['light']));
      expect([...row.over, ...row.qOver]).not.toContain(true);
      expect(row.overMonths).toEqual([]);
      expect(row.allocated).toEqual(rowOf(before.load).allocated);
      expect(row.cell).toEqual(rowOf(before.load).cell);
      expect(row.cell).toContain('160.0%');
      expect(after.load.overAllocated).toEqual([]);
      for (const key of ['team', 'teamAvailableDays', 'teamQ'] as const) expect(after.load[key], key).toEqual(before.load[key]);
      expect(after.load.contributions).toEqual(before.load.contributions);
      expect(after.projects).toEqual(before.projects);
      expect(after.notes).not.toContain('person.over_allocated');
      expect(after.health.status).toBe('pass');
      expect(after.summary).toMatchObject({ overAllocated: { people: 0, months: 0 }, load: { overAllocatedPeople: [] } });
      const own = (await r.call('GET', `/plan/people/${morgan.id}`, { query: { from: '2027-01', to: '2027-03' } })).body.data.load as Row;
      expect(own).toMatchObject({ band: ['light', 'light', 'light'], over: [false, false, false] });
      const only = (await r.call('GET', '/plan/load', { query: { kinds: 'project-manager' } })).body.data as { rows: Row[] };
      expect(only.rows.map((x) => x.personId)).toEqual([morgan.id]);

      // and back: the same months, in which the person becomes flagged
      const back = await r.call('POST', '/changes/preview', { token: true, body: { reason: REASON, operations: [{ op: 'update', entity: 'people', id: morgan.id, expectedVersion: morgan.version + 1, data: { kind: 'team' } }] } });
      expect(back.status, JSON.stringify(back.body)).toBe(200);
      expect(back.body.data.impact.load.changedCells.map((c: { ym: string; overBefore: boolean; overAfter: boolean }) => [c.ym, c.overBefore, c.overAfter])).toEqual([['2027-01', false, true], ['2027-02', false, true]]);

      const undone = await r.call('POST', `/changes/${applied.body.data.changeSetId ?? applied.body.changeSetId}/undo`, { body: { reason: 'Back again for the test.' } });
      expect(undone.status, JSON.stringify(undone.body)).toBeLessThan(300);
      expect((await reads(r)).load.overAllocated).toEqual([morgan.id]);
    } finally {
      await r.close();
    }
  });
});

describe('over-allocated means over 110 % (OWN-D74)', () => {
  it('OWN-D74 [api] 110% raises nothing in the load, the notes, the health or the summary; 110.1% does', async () => {
    const r = await refApp({ label: 'own74' });
    try {
      const taylor = await person(r, 'Taylor', 'team');
      const [, second] = await loaded(r, taylor.id, 100, 10);
      const at = await reads(r);
      expect(at.load.rows[0]?.allocated[1]).toBeCloseTo(110, 9);
      expect(at.load.rows[0]).toMatchObject({ overMonths: [], band: expect.arrayContaining(['full']) });
      expect(at.load.overAllocated).toEqual([]);
      expect(at.notes).not.toContain('person.over_allocated');
      expect(at.health.status).toBe('pass');
      expect(at.summary.overAllocated).toEqual({ people: 0, months: 0 });

      const assignment = (await r.call('GET', `/projects/${second?.key}/assignments`)).body.data[0] as { id: string; version: number };
      const raised = await r.call('PATCH', `/assignments/${assignment.id}`, { ifMatch: assignment.version, body: { allocationPercent: 10.1 } });
      expect(raised.status, JSON.stringify(raised.body)).toBe(200);
      const over = await reads(r);
      expect(over.load.overAllocated).toEqual([taylor.id]);
      expect(over.load.rows[0]?.band[1]).toBe('heavy');
      expect(over.notes).toContain('Taylor is allocated over 110% in Jan 27, Feb 27 (peak 110.1%)');
      expect(over.health.status).toBe('fail');
      expect(over.summary.overAllocated).toEqual({ people: 1, months: 2 });
    } finally {
      await r.close();
    }
  });
});
