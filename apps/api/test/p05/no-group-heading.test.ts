import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { asPlanner, refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';

afterAll(dropTestDbs);

// OWN-D9 as amended by OWN-D24: groups come first, ordered by the earliest start date of their members; every ungrouped project follows, by start date, as one run headed "No group" (when a group precedes it).
type RoadmapRow = { type: 'group'; groupId: string | null; name: string; projectCount: number } | { type: 'project'; project: { key: string; groupId: string | null; rank: number | null } };
const shape = (rows: RoadmapRow[]): string[] => rows.map((row) => (row.type === 'group' ? `#${row.name}(${row.projectCount})` : row.project.key));

async function seed(r: Ref, plan: { key: string; group: 'g1' | 'g2' | null; start?: string | null; rank?: number }[]): Promise<Record<string, string>> {
  const ids: Record<string, string> = {};
  for (const name of ['g1', 'g2']) ids[name] = (await r.call('POST', '/groups', { body: { name: name === 'g1' ? 'Platform' : 'Data' } })).body.data.id as string;
  for (const item of plan) {
    const res = await r.call('POST', '/projects', { body: { key: item.key, title: item.key.toUpperCase(), lifecycle: 'active', ...(item.rank ? { rank: item.rank } : {}), ...(item.start === null ? {} : { startDate: item.start ?? '2027-01-04' }), sizeDays: 5, ...(item.group ? { groupId: ids[item.group] } : {}) } });
    expect(res.status, item.key).toBe(201);
  }
  return ids;
}

describe('OWN-D9 group headings on plan.roadmap and plan.projects', () => {
  it('groups are ordered by the earliest start of their members and every ungrouped project follows them as one "No group" run by start date; plan.projects flags the same rows', async () => {
    const r = await refApp({ label: 'd9a' });
    try {
      const ids = await seed(r, [
        { key: 'aaa-one', group: 'g1', start: '2027-03-01', rank: 1 }, { key: 'bbb-two', group: null, start: '2027-01-04', rank: 1 }, { key: 'ccc-three', group: 'g2', start: '2027-02-01', rank: 1 },
        { key: 'ddd-four', group: null, start: '2027-01-11' }, { key: 'eee-five', group: null, start: null },
      ]);
      const rows = (await r.call('GET', '/plan/roadmap')).body.data.rows as RoadmapRow[];
      // Data (earliest start 2027-02-01) before Platform (2027-03-01), although both hold a project at rank 1; the ungrouped run is last, undated last
      expect(shape(rows)).toEqual(['#Data(1)', 'ccc-three', '#Platform(1)', 'aaa-one', '#No group(3)', 'bbb-two', 'ddd-four', 'eee-five']);
      const none = rows.filter((row) => row.type === 'group' && row.groupId === null);
      expect(none).toHaveLength(1);
      const list = (await r.call('GET', '/plan/projects')).body.data as { key: string; groupHeading: boolean; groupName: string | null; groupId: string | null }[];
      expect(list.map((p) => [p.key, p.groupHeading])).toEqual([['ccc-three', true], ['aaa-one', true], ['bbb-two', true], ['ddd-four', false], ['eee-five', false]]);
      // with a group filter the ungrouped run is absent, so no "No group" row and no heading flag for it
      const filtered = await r.call('GET', '/plan/roadmap', { query: { group: ids.g1 as string } });
      expect(filtered.status).toBe(200);
      expect(shape(filtered.body.data.rows as RoadmapRow[])).toEqual(['#Platform(1)', 'aaa-one']);
      const filteredList = (await r.call('GET', '/plan/projects', { query: { group: ids.g1 as string } })).body.data as { key: string; groupHeading: boolean }[];
      expect(filteredList.map((p) => [p.key, p.groupHeading])).toEqual([['aaa-one', true]]);
    } finally {
      await r.close();
    }
  }, 60_000);

  it('a plan without groups is plain start-date order with no heading; one ungrouped project after a group gets the "No group" row', async () => {
    const r = await refApp({ label: 'd9b' });
    try {
      await seed(r, [{ key: 'aaa-top', group: null, start: '2027-02-01', rank: 9 }, { key: 'bbb-top', group: null, start: '2027-01-04', rank: 8 }, { key: 'zzz-top', group: null, start: null }]);
      const flat = (await r.call('GET', '/plan/roadmap')).body.data.rows as RoadmapRow[];
      expect(shape(flat)).toEqual(['bbb-top', 'aaa-top', 'zzz-top']); // the rank is ignored for ungrouped projects
      expect(((await r.call('GET', '/plan/projects')).body.data as { groupHeading: boolean }[]).map((p) => p.groupHeading)).toEqual([false, false, false]);
      await r.call('POST', '/projects', { body: { key: 'ccc-grp', title: 'CCC', lifecycle: 'active', startDate: '2027-06-01', groupId: (await r.call('GET', '/groups')).body.data[0].id } });
      const rows = (await r.call('GET', '/plan/roadmap')).body.data.rows as RoadmapRow[];
      expect(shape(rows)).toEqual(['#Data(1)', 'ccc-grp', '#No group(3)', 'bbb-top', 'aaa-top', 'zzz-top']);
    } finally {
      await r.close();
    }
  }, 60_000);
});

describe('OWN-D22 unranked projects are in the plan', () => {
  const seedPlan = async (r: Ref): Promise<void> => {
    const person = (await r.call('POST', '/people', { body: { name: 'Pat Example', kind: 'team' } })).body.data.id as string;
    const make = async (body: Record<string, unknown>): Promise<string> => {
      const res = await r.call('POST', '/projects', { body: { lifecycle: 'active', ...body } });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return res.body.data.id as string;
    };
    const group = (await r.call('POST', '/groups', { body: { name: 'Platform' } })).body.data.id as string;
    await make({ key: 'rank-one', title: 'R1', rank: 1, startDate: '2027-01-04', sizeDays: 5 });
    await make({ key: 'r2-grouped', title: 'R2 grouped', rank: 2, groupId: group, startDate: '2027-01-04', sizeDays: 5 });
    await make({ key: 'u-member', title: 'U member', groupId: group, startDate: '2027-01-04', sizeDays: 5 });
    await make({ key: 'u-sized', title: 'U sized', startDate: '2027-01-04', sizeDays: 10 });
    await r.call('POST', `/projects/u-sized/assignments`, { body: { personId: person, allocationPercent: 50 } });
    await make({ key: 'u-nostart', title: 'U no start' }); // no rank, no group, no start date, no size, no assignment
    expect((await r.call('POST', '/projects', { body: { key: 'closed-one', title: 'Closed one', lifecycle: 'cancelled', closure: { date: '2027-01-05', outcome: 'Dropped.' } } })).status).toBe(201);
  };

  it('plan.projects, plan.roadmap, plan.summary and plan.load include unranked projects (ranked first inside a group only); the closed one stays out', async () => {
    const r = await refApp({ label: 'd22a' });
    try {
      await seedPlan(r);
      const list = (await r.call('GET', '/plan/projects')).body.data as { key: string; rank: number | null; groupHeading: boolean }[];
      // the group first (its ranked member, then its unranked one), then the ungrouped projects by start date (the rank-one project's rank is ignored), the undated last
      expect(list.map((p) => p.key)).toEqual(['r2-grouped', 'u-member', 'rank-one', 'u-sized', 'u-nostart']);
      expect(list.map((p) => p.rank)).toEqual([2, null, 1, null, null]);
      // any whole number is accepted, taken or not (OWN-D24)
      expect((await r.call('POST', '/projects', { body: { key: 'late-one', title: 'Late', rank: 2 } })).status).toBe(201);
      const rows = (await r.call('GET', '/plan/roadmap')).body.data.rows as RoadmapRow[];
      expect(shape(rows)).toEqual(['#Platform(2)', 'r2-grouped', 'u-member', '#No group(4)', 'rank-one', 'u-sized', 'late-one', 'u-nostart']);
      const summary = (await r.call('GET', '/plan/summary')).body.data;
      expect(summary.counts.projectsInPlan).toBe(6);
      expect(summary.counts.notInPlan).toEqual({ complete: 0, deferred: 0, cancelled: 1 });
      expect((summary.order as { key: string; rank: number | null }[]).map((o) => [o.key, o.rank])).toEqual([['r2-grouped', 2], ['rank-one', 1], ['u-member', null], ['u-sized', null], ['late-one', 2], ['u-nostart', null]]) // flat: start date, none last, then key;
      // the load counts the work of the unranked project with an allocation (10 days at 50 % of a person)
      const load = (await r.call('GET', '/plan/load', { query: { from: '2027-01', to: '2027-02' } })).body.data;
      const total = (load.team as number[]).reduce((sum, n) => sum + n, 0);
      expect(total).toBeGreaterThan(0);
      const sized = (load.rows as { allocated: number[] }[]).flatMap((row) => row.allocated);
      expect(sized.some((value) => value > 0)).toBe(true);
    } finally {
      await r.close();
    }
  }, 60_000);

  it('a project with no rank and no start date is a normal Roadmap row: it starts today, is unscheduled and misses its start', async () => {
    const r = await refApp({ label: 'd22b' });
    try {
      await seedPlan(r);
      const today = (await r.call('GET', '/plan/summary')).body.meta.today as string;
      const roadmap = (await r.call('GET', '/plan/roadmap')).body.data.rows as { type: string; project?: { key: string; rank: number | null; schedule: { start: string; state: string; missing: string[] }; geometry: { unscheduled: boolean; width: number } } }[];
      const row = roadmap.find((entry) => entry.type === 'project' && entry.project?.key === 'u-nostart')?.project;
      expect(row?.rank).toBeNull();
      expect(row?.schedule).toMatchObject({ start: today, state: 'unscheduled' });
      expect(row?.schedule.missing).toContain('start');
      expect(row?.geometry.unscheduled).toBe(true);
      expect(row?.geometry.width).toBeGreaterThan(0);
      const list = (await r.call('GET', '/plan/projects')).body.data as { key: string; schedule: { start: string; state: string; missing: string[] } }[];
      expect(list.find((p) => p.key === 'u-nostart')?.schedule).toMatchObject({ start: today, state: 'unscheduled' });
      expect(list.find((p) => p.key === 'u-nostart')?.schedule.missing).toContain('start');
    } finally {
      await r.close();
    }
  }, 60_000);

  it('projects.list inPlan=true is a plan lifecycle and not deleted, ranked or not; inPlan=false is the closed ones', async () => {
    const r = await refApp({ label: 'd22c' });
    try {
      await seedPlan(r);
      const keys = async (inPlan: boolean) => ((await r.call('GET', '/projects', { query: { inPlan: String(inPlan), limit: '50' } })).body.data as { key: string }[]).map((p) => p.key).sort();
      expect(await keys(true)).toEqual(['r2-grouped', 'rank-one', 'u-member', 'u-nostart', 'u-sized']);
      expect(await keys(false)).toEqual(['closed-one']);
    } finally {
      await r.close();
    }
  }, 60_000);

  it('plan.summary leaves out a restricted unranked project the caller cannot see', async () => {
    const r = await refApp({ label: 'd22d' });
    try {
      expect((await r.call('POST', '/projects', { body: { key: 'unr-open', title: 'Open one' } })).status).toBe(201);
      const secret = await r.call('POST', '/projects', { body: { key: 'unr-secret', title: 'Secret one', visibility: 'restricted' } });
      expect(secret.status).toBe(201);
      const inPlan = async (headers?: Record<string, string>) => (await r.call('GET', '/plan/summary', headers ? { headers } : {})).body.data.counts.projectsInPlan as number;
      expect(await inPlan()).toBe(2);
      expect(await inPlan(asPlanner([]))).toBe(1);
      expect(await inPlan(asPlanner([secret.body.data.id as string]))).toBe(2);
    } finally {
      await r.close();
    }
  }, 60_000);
});
