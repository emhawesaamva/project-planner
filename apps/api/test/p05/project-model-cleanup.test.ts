import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { fixtureApp } from '../support/projects.ts';
import { sortDatedItems } from '../../src/services/plan/models.ts';

afterAll(dropTestDbs);

type Note = { code: string; projectId: string | null; personId: string | null; key: string };
type Item = { type: string; date: string | null; fromMonth: string | null; refId: string };
const when = (item: Item): string => item.date ?? item.fromMonth ?? '9999';

describe('plan.project cleanup (R1-CLEANUP)', () => {
  it('R1CL-1 [api] plan.project scheduleNotes holds only this project\'s notes (no person-level notes), the same as plan.scheduleNotes for that project', async () => {
    const r = await fixtureApp('r1cl1');
    // OWN-D38: the fixture has no person-level note of its own any more (nobody is over-allocated once the load stops where each project's work ends), so one is made:
    // Blake at 100% on the event Eta (an event carries its allocation on every day of its dates) is over 110% in at least one month Eta runs (OWN-D74)
    // UC-17 (OWN-D64): Eta is paused in the fixture and a paused project loads no one, so it is resumed first
    const eta = (await r.call('GET', '/projects/eta-reporting')).body.data as { version: number };
    const resumed = await r.call('PATCH', '/projects/eta-reporting', { ifMatch: eta.version, body: { lifecycle: 'active', reason: 'Resumed for the test.' } });
    expect(resumed.status, JSON.stringify(resumed.body)).toBe(200);
    const blake = await r.db.collection('people').findOne({ name: 'Blake' });
    const added = await r.call('POST', '/projects/eta-reporting/assignments', { body: { personId: String(blake?._id), allocationPercent: 100, reason: 'A person-level note for the test.' } });
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    const all = (await r.call('GET', '/plan/schedule-notes')).body.data.notes as Note[];
    // the plan now has a person-level note, so the filter is exercised
    expect(all.filter((n) => n.projectId === null).map((n) => n.code)).toEqual(['person.over_allocated']);
    expect(all.some((n) => n.projectId === null)).toBe(true);
    const keys = ((await r.call('GET', '/plan/projects')).body.data as { key: string; id: string }[]);
    let withNotes = 0;
    for (const { key, id } of keys) {
      const notes = (await r.call('GET', `/plan/projects/${key}`)).body.data.scheduleNotes as Note[];
      for (const n of notes) expect(n.projectId, `${key} ${n.code}`).toBe(id);
      expect(notes.map((n) => n.code).sort(), key).toEqual(all.filter((n) => n.projectId === id).map((n) => n.code).sort());
      if (notes.length > 0) withNotes += 1;
    }
    expect(withNotes).toBeGreaterThan(0);
  });

  it('R1CL-2 [api] plan.project datedItems is in date order for every plan project (day, else first month, undated last)', async () => {
    const r = await fixtureApp('r1cl2');
    const keys = ((await r.call('GET', '/plan/projects')).body.data as { key: string }[]).map((p) => p.key);
    let checked = 0;
    for (const key of keys) {
      const items = (await r.call('GET', `/plan/projects/${key}`)).body.data.datedItems as Item[];
      for (let i = 1; i < items.length; i += 1) expect(when(items[i - 1] as Item) <= when(items[i] as Item), `${key} item ${i}`).toBe(true);
      checked += items.length;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('R1CL-3 [unit] sortDatedItems orders by day, then month-level, then undated, and keeps the input order on ties', () => {
    const item = (refId: string, date: string | null, fromMonth: string | null): Item => ({ type: 'x', date, fromMonth, refId });
    const sorted = sortDatedItems([item('a', '2027-02-01', '2027-02'), item('b', null, '2027-01'), item('c', '2027-01-15', '2027-01'), item('d', null, null), item('e', '2027-01-15', '2027-01'), item('f', '2027-01-04', '2027-01')]);
    expect(sorted.map((i) => i.refId)).toEqual(['b', 'f', 'c', 'e', 'a', 'd']);
  });
});
