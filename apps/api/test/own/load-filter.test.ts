// Owner 2026-12-30: a filter that leaves projects out narrows the figures of `plan.load`; the colours, the over-allocation and its counts stay those of each
// person's whole load, which `allocatedAll` gives. An event carries its allocations on every one of its days, so the figures are exact. Synthetic data only.
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';

afterAll(dropTestDbs);

type Row = { personId: string; allocated: number[]; allocatedAll?: number[]; band: string[]; over: boolean[]; qBand: string[]; qOver: boolean[]; overMonths: string[]; cell: string[] };
type Load = { months: { ym: string }[]; rows: Row[]; overAllocated: string[]; contributions: { label: string }[] };

describe('the load under a filter', () => {
  it('[api] keeps band, over, overMonths and overAllocated of the whole load for a text and a status filter; the figures and the contributions are of the kept projects; a person filter is no such filter', async () => {
    const r = await refApp({ label: 'ownloadfilter' });
    try {
      const person = (await r.call('POST', '/people', { body: { name: 'Avery', kind: 'team', capacity: [{ from: null, percent: 100 }] } })).body.data as { id: string };
      const dates = { type: 'event', startDate: '2027-01-01', finishDate: '2027-02-28', lifecycle: 'active' };
      const first = await makeProject(r, { ...dates, title: 'Harbour fair' });
      const second = await makeProject(r, { ...dates, title: 'Garden fair', lifecycle: 'proposed' });
      for (const [project, percent] of [[first, 90], [second, 45]] as const) {
        const set = await r.call('POST', `/projects/${project.key}/assignments`, { body: { personId: person.id, allocationPercent: percent } });
        expect(set.status, JSON.stringify(set.body)).toBe(201);
      }
      const read = async (query: Record<string, string>): Promise<Load> => {
        const answer = await r.call('GET', '/plan/load', { query });
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        return answer.body.data as Load;
      };
      const all = await read({});
      const full = all.rows[0] as Row;
      const january = all.months.findIndex((month) => month.ym === '2027-01');
      expect(full.allocated[january]).toBeCloseTo(135, 9);
      expect([full.band[january], full.over[january], full.overMonths]).toEqual(['over', true, ['2027-01', '2027-02']]);
      expect(full).not.toHaveProperty('allocatedAll');

      for (const [name, value] of [['q', 'Garden'], ['lifecycle', 'proposed']] as const) {
        const kept = await read({ [name]: value });
        const row = kept.rows[0] as Row;
        expect(row.allocated[january]).toBeCloseTo(45, 9);
        expect(row.cell[january]).toBe('45.0%');
        expect(row.allocatedAll).toEqual(full.allocated);
        for (const key of ['band', 'over', 'qBand', 'qOver', 'overMonths'] as const) expect(row[key], key).toEqual(full[key]);
        expect(kept.overAllocated).toEqual([person.id]);
        expect([...new Set(kept.contributions.map((c) => c.label))]).toEqual(['Garden fair']);
      }
      expect((await read({ person: person.id })).rows[0]).toEqual(full);
    } finally {
      await r.close();
    }
  });
});
