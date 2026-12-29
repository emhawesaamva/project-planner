import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { fixtureApp } from '../support/projects.ts';
import { LOAD_IMPACT_CELLS } from '../../src/services/plan/index.ts';
import { OWNER_PRINCIPAL } from '../support/test-app.ts';

afterAll(dropTestDbs);

// Worksheet: docs/golden/p5c-impact.md (QA-208: rate 0.5 x 0.6 + 0.2 x 0.8 = 0.46; 21 days 9.66, 22 days 10.12)
describe('availability writes report the load they move (P5c)', () => {
  it('P07-AC-01 [api] people.capacity.set from 2027-01-15 at 60 returns meta.loadImpact with exactly four changed cells; replace and update take include=loadImpact; set returns at most 12 cells', async () => {
    const r = await fixtureApp('p7imp');
    const avery = await r.db.collection('people').findOne({ name: 'Avery' });

    const set = await r.call('PUT', `/people/${avery?._id}/capacity/2027-01-15`, { body: { percent: 60 } });
    expect(set.status, JSON.stringify(set.body)).toBe(201);
    const impact = set.body.meta.loadImpact as { months: string[]; changedCells: { name: string; ym: string; before: number; after: number }[]; overAllocatedBefore: string[]; overAllocatedAfter: string[] };
    expect(impact.months).toHaveLength(12);
    expect(impact.changedCells).toHaveLength(4);
    const at = (name: string, ym: string) => impact.changedCells.find((c) => c.name === name && c.ym === ym) as { before: number; after: number };
    // OWN-D38: the load stops where the work ends and the last day is only partly used. Before: Alpha's 10 days at 0.56 a day are 17 6/7 days in February:
    // Avery 50 x 17 6/7 / 19 = 46.992481, Blake 18.796992 (OWN-D99: February has 19 working days). After: the rate is 0.30 + 0.16 = 0.46, 21 17/23 days: February 50 and 20, and 2 17/23 days in March
    // (Alpha now ends 2027-03-03): Avery 50 x 2.739130 / 23 = 5.954631, Blake 20 x 2.739130 / 23 = 2.381853 (before OWN-D38: 45 -> 50, 4.3478; 18 -> 20, 1.7391)
    const alphaDays = 18 - 1 / 7;
    const marchDays = 3 - 6 / 23;
    expect(at('Avery', '2027-02').before).toBeCloseTo((50 * alphaDays) / 19, 9);
    expect(at('Avery', '2027-02').after).toBeCloseTo(50, 9);
    expect(at('Avery', '2027-03').before).toBe(0);
    expect(at('Avery', '2027-03').after).toBeCloseTo((50 * marchDays) / 23, 9);
    expect(at('Blake', '2027-02').before).toBeCloseTo((20 * alphaDays) / 19, 9);
    expect(at('Blake', '2027-02').after).toBeCloseTo(20, 9);
    expect(at('Blake', '2027-03').after).toBeCloseTo((20 * marchDays) / 23, 9);
    expect(set.body.meta.truncated).toBeUndefined();
    expect(impact.overAllocatedBefore).toEqual([]); // OWN-D38: nobody is over-allocated on the fixture (Blake was, at 110% in December and January, while his load ran to the milestones of Jan 29; it is 68.9% and nothing now)
    expect(impact.overAllocatedAfter).toEqual([]);

    // replace and update report it only on request (include=loadImpact)
    const fresh = await r.db.collection('people').findOne({ name: 'Avery' });
    const plain = await r.call('PUT', `/people/${avery?._id}/capacity`, { ifMatch: Number(fresh?.version), body: { capacity: [{ from: null, percent: 100, note: null }, { from: '2027-01-15', percent: 60, note: null }] } });
    expect(plain.status, JSON.stringify(plain.body)).toBe(200);
    expect(plain.body.meta).toBeUndefined();
    const again = await r.db.collection('people').findOne({ name: 'Avery' });
    const replaced = await r.call('PUT', `/people/${avery?._id}/capacity`, { ifMatch: Number(again?.version), query: { include: 'loadImpact' }, body: { capacity: [{ from: null, percent: 100, note: null }] } });
    expect(replaced.status, JSON.stringify(replaced.body)).toBe(200);
    expect(replaced.body.meta.loadImpact.changedCells.length).toBe(4); // dropping the row moves Alpha back
    const last = await r.db.collection('people').findOne({ name: 'Avery' });
    const updated = await r.call('PATCH', `/people/${avery?._id}`, { ifMatch: Number(last?.version), query: { include: 'loadImpact' }, body: { capacity: [{ from: null, percent: 100, note: null }, { from: '2027-01-15', percent: 60, note: null }] } });
    expect(updated.status, JSON.stringify(updated.body)).toBe(200);
    expect(updated.body.meta.loadImpact.changedCells).toHaveLength(4);
    expect((await r.call('PATCH', `/people/${avery?._id}`, { ifMatch: updated.body.data.version, body: { team: 'Core' } })).body.meta).toBeUndefined();
    expect((await r.call('PATCH', `/people/${avery?._id}`, { ifMatch: updated.body.data.version + 1, query: { include: 'bogus' }, body: { team: 'Core' } })).status).toBe(422);

    // at most 12 cells: a longer list is cut and named in meta.truncated (service level: three people change at once)
    const session = r.db.client.startSession();
    try {
      await session.withTransaction(async () => {
        const measured = await r.services.planCalc.withLoadImpact({ session, access: OWNER_PRINCIPAL.access, today: '2026-12-04' }, async () => {
          for (const name of ['Blake', 'Devon', 'Casey']) {
            const doc = await r.db.collection('people').findOne({ name }, { session });
            await r.services.changes.apply({ access: OWNER_PRINCIPAL.access, actor: OWNER_PRINCIPAL.actor, channel: 'api', requestId: 'req_test', today: '2026-12-04', session },
              { operations: [{ op: 'update', entity: 'people', id: String(doc?._id), expectedVersion: Number(doc?.version), data: { capacity: [{ from: null, percent: 10, note: null }] } }], reason: 'Cut availability to 10 percent.' });
          }
        });
        expect(measured.loadImpact.changedCells).toHaveLength(LOAD_IMPACT_CELLS);
        expect(measured.truncated).toBe(true);
        await session.abortTransaction();
      });
    } finally {
      await session.endSession();
    }
  }, 120_000);
});
