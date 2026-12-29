import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { etagOf, refApp } from '../support/ref.ts';

afterAll(dropTestDbs);

describe('availability', () => {
  it('P02-AC-03 [api] capacity rows are sorted with the null row first, at most one null row, percent in [0,100] or null (OWN-D48: 0 is not available), duplicate from is capacity.from_duplicate, out of range is capacity.percent_range; replace, set (start literal) and delete behave per Part 5', async () => {
    const r = await refApp({ label: 'capacity' });
    try {
      const created = await r.call('POST', '/people', { body: { name: 'Avery', kind: 'team' } });
      const id = created.body.data.id as string;
      let version = created.body.data.version as number;

      // replace: the server sorts, the null row first
      const replaced = await r.call('PUT', `/people/${id}/capacity`, { ifMatch: version, body: { capacity: [{ from: '2027-03-01', percent: 90 }, { from: '2027-01-01', percent: 50, note: 'ramp' }, { percent: 100 }] } });
      expect(replaced.status).toBe(200);
      expect(replaced.body.data.capacity).toEqual([{ from: null, percent: 100, note: null }, { from: '2027-01-01', percent: 50, note: 'ramp' }, { from: '2027-03-01', percent: 90, note: null }]);
      version = etagOf(replaced.headers);
      const listed = await r.call('GET', `/people/${id}/capacity`);
      expect(listed.body.data).toEqual(replaced.body.data.capacity);
      expect(etagOf(listed.headers)).toBe(version);

      // refusals: nothing is written
      const refuse = async (rows: unknown[], code: string, label: string) => {
        const response = await r.call('PUT', `/people/${id}/capacity`, { ifMatch: version, body: { capacity: rows } });
        expect(response.status, label).toBe(422);
        expect(response.body.errors[0].code, label).toBe(code);
      };
      await refuse([{ from: '2027-01-01', percent: 50 }, { from: '2027-01-01', percent: 60 }], 'capacity.from_duplicate', 'duplicate from');
      await refuse([{ percent: 50 }, { percent: 60 }], 'capacity.from_duplicate', 'two null rows');
      // OWN-D48: 0 is accepted ("not available": a person who leaves, joins later or is on leave); see the accepted rows below
      await refuse([{ percent: 100.5 }], 'capacity.percent_range', 'over 100');
      await refuse([{ percent: -1 }], 'capacity.percent_range', 'negative');
      await refuse([{ from: '2027-02-30', percent: 50 }], 'capacity.from_invalid', 'not a real day');
      await refuse([{ percent: 33.33 }], 'value.precision_exceeded', 'two decimals');
      // a null percent is "not set" and allowed
      expect((await r.call('PUT', `/people/${id}/capacity`, { ifMatch: version, body: { capacity: [{ from: '2027-01-01', percent: null }] } })).status).toBe(200);
      version = etagOf((await r.call('GET', `/people/${id}/capacity`)).headers);
      // OWN-D48: 0 is "not available" and allowed (the person leaves on 2027-03-01)
      const zero = await r.call('PUT', `/people/${id}/capacity`, { ifMatch: version, body: { capacity: [{ from: '2027-01-01', percent: null }, { from: '2027-03-01', percent: 0, note: 'Leaves' }] } });
      expect(zero.status, JSON.stringify(zero.body)).toBe(200);
      version = etagOf((await r.call('GET', `/people/${id}/capacity`)).headers);
      expect((await r.call('PUT', `/people/${id}/capacity`, { ifMatch: version, body: { capacity: [{ from: '2027-01-01', percent: null }] } })).status).toBe(200);
      version = etagOf((await r.call('GET', `/people/${id}/capacity`)).headers);

      // set: `start` is the null row; 201 when a row is added, 200 when one is updated
      const added = await r.call('PUT', `/people/${id}/capacity/start`, { body: { percent: 80 } });
      expect(added.status).toBe(201);
      expect(added.body.data.capacity[0]).toEqual({ from: null, percent: 80, note: null });
      const updated = await r.call('PUT', `/people/${id}/capacity/start`, { body: { percent: 75, note: 'part time' } });
      expect(updated.status).toBe(200);
      expect(updated.body.data.capacity[0]).toEqual({ from: null, percent: 75, note: 'part time' });
      const dated = await r.call('PUT', `/people/${id}/capacity/2027-06-01`, { body: { percent: 60, expectedVersion: etagOf(updated.headers) } });
      expect(dated.status).toBe(201);
      expect(dated.body.data.capacity.map((row: { from: string | null }) => row.from)).toEqual([null, '2027-01-01', '2027-06-01']);
      // a stale expectedVersion is 409; a bad percent is 422 with the capacity code
      expect((await r.call('PUT', `/people/${id}/capacity/2027-07-01`, { body: { percent: 60, expectedVersion: 1 } })).status).toBe(409);
      const outOfRange = await r.call('PUT', `/people/${id}/capacity/2027-07-01`, { body: { percent: 101 } });
      expect(outOfRange.status).toBe(422);
      expect(outOfRange.body.errors[0].code).toBe('capacity.percent_range');
      expect((await r.call('PUT', `/people/${id}/capacity/not-a-date`, { body: { percent: 60 } })).status).toBe(404);

      // delete: by from; 404 when no row has it; needs If-Match
      const current = etagOf((await r.call('GET', `/people/${id}/capacity`)).headers);
      expect((await r.call('DELETE', `/people/${id}/capacity/2027-01-01`)).status).toBe(428);
      const removed = await r.call('DELETE', `/people/${id}/capacity/2027-01-01`, { ifMatch: current });
      expect(removed.status).toBe(200);
      expect(removed.body.data.capacity.map((row: { from: string | null }) => row.from)).toEqual([null, '2027-06-01']);
      expect((await r.call('DELETE', `/people/${id}/capacity/2027-01-01`, { ifMatch: etagOf(removed.headers) })).status).toBe(404);
      const noRow = await r.call('DELETE', `/people/${id}/capacity/start`, { ifMatch: etagOf(removed.headers) });
      expect(noRow.status).toBe(200);
      expect(noRow.body.data.capacity.map((row: { from: string | null }) => row.from)).toEqual(['2027-06-01']);
    } finally {
      await r.close();
    }
  });

  it('P02-AC-23 [api] people.create and people.update accept the whole capacity array with replace semantics and the same validation as the capacity operations; no loadImpact', async () => {
    const r = await refApp({ label: 'capacity-whole' });
    try {
      const created = await r.call('POST', '/people', { body: { name: 'Casey', kind: 'team', capacity: [{ from: '2027-03-01', percent: 90 }, { percent: 70 }] } });
      expect(created.status).toBe(201);
      expect(created.body.data.capacity).toEqual([{ from: null, percent: 70, note: null }, { from: '2027-03-01', percent: 90, note: null }]);
      expect(created.body).not.toHaveProperty('meta');
      const id = created.body.data.id as string;
      // replace semantics: the array in the body is the whole history
      const updated = await r.call('PATCH', `/people/${id}`, { ifMatch: 1, body: { capacity: [{ from: '2027-05-01', percent: 50 }] } });
      expect(updated.status).toBe(200);
      expect(updated.body.data.capacity).toEqual([{ from: '2027-05-01', percent: 50, note: null }]);
      expect(updated.body).not.toHaveProperty('meta');
      // the same errors as the capacity operations
      const dup = await r.call('PATCH', `/people/${id}`, { ifMatch: 2, body: { capacity: [{ from: '2027-05-01', percent: 50 }, { from: '2027-05-01', percent: 60 }] } });
      expect(dup.status).toBe(422);
      expect(dup.body.errors[0].code).toBe('capacity.from_duplicate');
      const range = await r.call('POST', '/people', { body: { name: 'Devon', kind: 'team', capacity: [{ percent: 120 }] } });
      expect(range.status).toBe(422);
      expect(range.body.errors[0].code).toBe('capacity.percent_range');
      // a patch without capacity leaves the history alone
      const renamed = await r.call('PATCH', `/people/${id}`, { ifMatch: 2, body: { team: 'Core' } });
      expect(renamed.body.data.capacity).toEqual([{ from: '2027-05-01', percent: 50, note: null }]);
    } finally {
      await r.close();
    }
  });
});
