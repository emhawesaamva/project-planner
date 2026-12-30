// Owner 2026-12-30: the schedule notes, the plan health and the change preview read every month in which anyone has load, not only the default window, and the
// page of a person reads the months of `plan.load`. Synthetic data only. Today is 2026-12-04, so the default window ends in November 2027.
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';

afterAll(dropTestDbs);

const REASON = 'Load in a far month, for a test.';
interface Cell { personId: string; ym: string; before: number; after: number; overBefore: boolean; overAfter: boolean }
interface Load { months: { ym: string }[]; rows: { personId: string; allocated: number[]; over: boolean[]; overMonths: string[]; peakAllocated: number }[] }

const person = async (r: Ref, name: string, capacity = [{ from: '2026-12-01', percent: 100 }]): Promise<{ id: string; version: number }> => {
  const made = await r.call('POST', '/people', { body: { name, kind: 'team', capacity } });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  return made.body.data;
};
async function event(r: Ref, personId: string, startDate: string, finishDate: string, allocationPercent: number) {
  const made = await makeProject(r, { type: 'event', startDate, finishDate });
  const set = await r.call('POST', `/projects/${made.key}/assignments`, { body: { personId, allocationPercent } });
  expect(set.status, JSON.stringify(set.body)).toBe(201);
  return made;
}
const notes = async (r: Ref): Promise<string> => JSON.stringify((await r.call('GET', '/plan/schedule-notes')).body.data);
interface Summary { overAllocated: { people: number; months: number }; load: { months: string[]; team: number[]; overAllocatedPeople: { key: string; peak: number; months: { ym: string }[] }[] } }
const summary = async (r: Ref, query: Record<string, string> = {}): Promise<Summary> => (await r.call('GET', '/plan/summary', { query })).body.data;
const health = async (r: Ref, query: Record<string, string> = {}): Promise<{ status: string }> => (await r.call('GET', '/plan/health', { query })).body.data.checks.find((one: { id: string }) => one.id === 'load');

describe('the checks read every month that has load (owner 2026-12-30)', () => {
  it('[api] an overload after the default window, and one more than 36 months away, are in the notes, the health and the preview; a range that is asked for is kept', async () => {
    const r = await refApp({ label: 'ownfar' });
    try {
      const avery = await person(r, 'Avery');
      await event(r, avery.id, '2028-02-01', '2028-02-29', 100);
      const second = await event(r, avery.id, '2030-06-01', '2030-06-30', 60);
      expect(await notes(r)).not.toContain('person.over_allocated');
      expect((await health(r)).status).toBe('pass');

      const move = (startDate: string, finishDate: string, version: number) => [{ op: 'update', entity: 'projects', id: second.id, expectedVersion: version, data: { startDate, finishDate } }];
      const versionNow = async (): Promise<number> => ((await r.call('GET', `/projects/${second.key}`)).body.data as { version: number }).version;
      const preview = async (operations: unknown): Promise<{ load: { months: string[]; changedCells: Cell[]; overAllocatedAfter: string[] }; scheduleNotes: { added: { code: string }[] } }> => {
        const answer = await r.call('POST', '/changes/preview', { body: { operations } });
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        return answer.body.data.impact;
      };
      // from June 2030 to February 2028: the month it leaves was the last one with load, and is listed as well
      const operations = move('2028-02-01', '2028-02-29', await versionNow());
      const impact = await preview(operations);
      expect(impact.load.changedCells.map((cell) => [cell.ym, cell.before, cell.after, cell.overBefore, cell.overAfter])).toEqual([['2028-02', 100, 160, false, true], ['2030-06', 60, 0, false, false]]);
      expect(impact.load.months.at(-1)).toBe('2030-06');
      expect(impact.load.overAllocatedAfter).toEqual([avery.id]);
      expect(impact.scheduleNotes.added.map((note) => note.code)).toContain('person.over_allocated');

      expect((await r.call('POST', '/changes', { token: true, body: { reason: REASON, operations } })).status).toBe(201);
      expect(await notes(r)).toContain('Avery is allocated over 110% in Feb 28 (peak 160%)');
      expect((await health(r)).status).toBe('fail');
      expect((await health(r, { from: '2026-12', to: '2027-11' })).status).toBe('pass');
      // plan.summary counts the same months as its own health check; the team's months stay those of the window
      const all = await summary(r);
      expect(all.overAllocated).toEqual({ people: 1, months: 1 });
      expect(all.load.overAllocatedPeople).toMatchObject([{ key: avery.id, peak: 160, months: [{ ym: '2028-02' }] }]);
      expect(all.load.months).toHaveLength(12);
      expect(all.load.months.at(-1)).toBe('2027-11');
      expect(all.load.team).toHaveLength(12);
      expect((await summary(r, { from: '2026-12', to: '2027-11' })).overAllocated).toEqual({ people: 0, months: 0 }); // a range that is asked for is kept, as for the health

      await event(r, avery.id, '2031-03-01', '2031-03-31', 70);
      await event(r, avery.id, '2031-03-01', '2031-03-31', 50); // more than 36 months from today
      expect(await notes(r)).toContain('Avery is allocated over 110% in Feb 28, Mar 31 (peak 160%)');
      expect((await summary(r)).overAllocated).toEqual({ people: 1, months: 2 });
    } finally {
      await r.close();
    }
  });

  it('[api] the page of a person has the months of People, so the peak and the months over 110% agree', async () => {
    const r = await refApp({ label: 'ownperson' });
    try {
      const avery = await person(r, 'Avery');
      await event(r, avery.id, '2027-10-01', '2027-10-31', 80);
      await event(r, avery.id, '2027-10-01', '2027-10-31', 50); // after six months, inside the window
      const all = (await r.call('GET', '/plan/load')).body.data as Load;
      const own = (await r.call('GET', `/plan/people/${avery.id}`)).body.data.load as Load['rows'][number];
      const row = all.rows.find((one) => one.personId === avery.id);
      expect(own.allocated).toHaveLength(all.months.length);
      expect(own).toMatchObject({ allocated: row?.allocated, over: row?.over, overMonths: ['2027-10'], peakAllocated: 130 });
      expect(row).toMatchObject({ overMonths: ['2027-10'], peakAllocated: 130 });
    } finally {
      await r.close();
    }
  });

  it('[api] the load is of the working days on which the person is available: 150% on each day present reads 150% and is flagged', async () => {
    const r = await refApp({ label: 'ownaway' });
    try {
      const avery = await person(r, 'Avery', [{ from: '2026-12-01', percent: 100 }, { from: '2027-03-01', percent: 0 }, { from: '2027-03-15', percent: 100 }, { from: '2027-04-01', percent: 0 }, { from: '2027-05-01', percent: 50 }]);
      await event(r, avery.id, '2027-03-01', '2027-05-31', 100);
      await event(r, avery.id, '2027-03-01', '2027-05-31', 50);
      const load = (await r.call('GET', '/plan/load', { query: { from: '2027-03', to: '2027-05' } })).body.data as Load & { contributions: { ym: string; availableWeekdays: number; weekdays: number; activeDays: number }[] };
      expect(load.rows.find((one) => one.personId === avery.id)).toMatchObject({ allocated: [150, 0, 150], over: [true, false, true] });
      const march = load.contributions.find((one) => one.ym === '2027-03');
      expect(march).toMatchObject({ activeDays: 13, availableWeekdays: 13, weekdays: 23 }); // 15 to 31 March 2027; no holiday in March
    } finally {
      await r.close();
    }
  });
});
