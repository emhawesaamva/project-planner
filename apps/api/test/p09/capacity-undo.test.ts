import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { fixtureApp } from '../support/projects.ts';

afterAll(dropTestDbs);

/** The load model without the versions of the people it was computed from (an undo restores the values, never the versions). */
const values = (model: unknown): unknown => JSON.parse(JSON.stringify(model, (key, value: unknown) => (key === 'personVersion' ? undefined : value)));

// Worksheet: docs/golden/p5c-impact.md (QA-208: the Avery row from 2027-01-15 at 60 % moves Alpha's End date 2027-02-24 to 2027-03-02)
describe('capacity is plan data (R1-UNDO)', () => {
  it('P09-AC-37 [api] a people update carrying the whole capacity array is previewed by changes.preview (with load impact), applied by changes.apply, and reversed by changes.undo, which restores the previous array', async () => {
    const r = await fixtureApp('p9cap');
    try {
      const avery = (await r.db.collection('people').findOne({ name: 'Avery' })) as unknown as { _id: string; version: number; capacity: unknown[] };
      const next = [...avery.capacity, { from: '2027-01-15', percent: 60, note: null }];
      const operations = [{ op: 'update', entity: 'people', id: avery._id, expectedVersion: avery.version, data: { capacity: next } }];
      const loadOf = async (): Promise<unknown> => values((await r.call('GET', '/plan/load')).body.data);
      const loadBefore = await loadOf();

      // preview: valid, with the load impact of the new row, and nothing written
      const changeSets = await r.db.collection('changeSets').countDocuments({});
      const preview = await r.call('POST', '/changes/preview', { token: true, body: { operations, reason: 'Avery goes part time.' } });
      expect(preview.status, JSON.stringify(preview.body)).toBe(200);
      expect(preview.body.data.valid).toBe(true);
      expect(preview.body.data.impact.load.changedCells).toHaveLength(4);
      expect(preview.body.data.impact.finishChanges).toEqual([expect.objectContaining({ projectKey: 'alpha-upgrade', before: '2027-02-25', after: '2027-03-03' })]);
      expect(await r.db.collection('changeSets').countDocuments({})).toBe(changeSets);

      // apply, with the preview's hash: the person carries the new array and the audit record the whole array
      const applied = await r.call('POST', '/changes', { token: true, body: { operations, reason: 'Avery goes part time.', previewHash: preview.body.data.previewHash }, key: 'cap-apply' });
      expect(applied.status, JSON.stringify(applied.body)).toBe(201);
      expect(await r.db.collection('people').findOne({ _id: avery._id as never })).toMatchObject({ capacity: next, version: avery.version + 1 });
      expect(await r.db.collection('auditLog').findOne({ changeSetId: applied.body.changeSetId, entityId: avery._id })).toMatchObject({ reason: 'Avery goes part time.', diff: [{ path: '/capacity', before: avery.capacity, after: next }] });
      const loadAfter = await loadOf();
      expect(loadAfter).not.toEqual(loadBefore);

      // undo: the previous array is back, the load is what it was, and the undo is a change set of its own
      const undone = await r.call('POST', `/changes/${applied.body.changeSetId}/undo`, { token: true, body: { reason: 'Avery stays full time.' } });
      expect(undone.status, JSON.stringify(undone.body)).toBe(201);
      expect(await r.db.collection('people').findOne({ _id: avery._id as never })).toMatchObject({ capacity: avery.capacity, version: avery.version + 2 });
      expect(await r.db.collection('auditLog').findOne({ changeSetId: undone.body.changeSetId, entityId: avery._id })).toMatchObject({ diff: [{ path: '/capacity', before: next, after: avery.capacity }] });
      expect(await loadOf()).toEqual(loadBefore);

      // redo puts the new array back
      const redone = await r.call('POST', `/changes/${applied.body.changeSetId}/redo`, { token: true, body: { reason: 'Avery goes part time after all.' } });
      expect(redone.status, JSON.stringify(redone.body)).toBe(201);
      expect(await r.db.collection('people').findOne({ _id: avery._id as never })).toMatchObject({ capacity: next, version: avery.version + 3 });
      expect(await loadOf()).toEqual(loadAfter);
    } finally {
      await r.close();
    }
  }, 60_000);

  it('OWN-D150-AC-21 [api] the preview gives the available days of each changed month after the change (working days x capacity): 0 for a month of no capacity, which reads "not available"', async () => {
    const r = await fixtureApp('p9away');
    try {
      const avery = (await r.db.collection('people').findOne({ name: 'Avery' })) as unknown as { _id: string; version: number; capacity: unknown[] };
      // away for the whole of February 2027 (19 working days: Mon Feb 15 is a holiday), back on Mar 1
      const next = [...avery.capacity, { from: '2027-02-01', percent: 0, note: null }, { from: '2027-03-01', percent: 80, note: null }];
      const preview = await r.call('POST', '/changes/preview', { token: true, body: { operations: [{ op: 'update', entity: 'people', id: avery._id, expectedVersion: avery.version, data: { capacity: next } }], reason: 'Avery is away in February.' } });
      expect(preview.status, JSON.stringify(preview.body)).toBe(200);
      const cells = (preview.body.data.impact.load.changedCells as { personId: string; ym: string; after: number; availableDaysAfter: number }[]).filter((cell) => cell.personId === avery._id);
      const february = cells.find((cell) => cell.ym === '2027-02');
      expect(february).toMatchObject({ after: 0, availableDaysAfter: 0 });
      for (const cell of cells.filter((one) => one.ym !== '2027-02')) expect(cell.availableDaysAfter, cell.ym).toBeGreaterThan(0);
      // nothing was written: the Workload page still has February at 19 working days x 80 %
      const load = (await r.call('GET', '/plan/load')).body.data as { months: { start: string }[]; rows: { personId: string; availableDays: number[] }[] };
      const index = load.months.findIndex((month) => month.start.startsWith('2027-02'));
      expect(load.rows.find((row) => row.personId === avery._id)?.availableDays[index]).toBeCloseTo(15.2, 5);
    } finally {
      await r.close();
    }
  }, 60_000);
});
