// P4 (OWN-D75): `plan.quarters` puts a project with no start date in no quarter and lists it once in `noStart`, with no dates.
import { afterAll, describe, expect, it } from 'vitest';
import { QuartersView } from '@pp/schema/plan';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';

afterAll(dropTestDbs);

interface Data { quarters: { projectCount: number; projects: { key: string }[] }[]; noStart: { key: string; missing: string[]; sizeText: string; items: { refType: string }[] }[]; tail: { projectsContinuingPastLastQuarter: number } }

describe('P4 (OWN-D75) plan.quarters', () => {
  it('OWN-D75 [api] a project with no start date is in noStart and in no quarter, whatever the range and the filters; it moves to its quarter when it gets a start date', async () => {
    const r = await refApp({ label: 'p4quarters' });
    try {
      const plan = await makeProject(r, { key: 'has-no-start', lifecycle: 'active', sizeDays: 5 });
      await makeProject(r, { key: 'has-a-start', lifecycle: 'active', startDate: '2026-11-02' });
      await r.call('POST', '/projects/has-no-start/milestones', { body: { name: 'Dated', date: '2027-02-01' } });
      const read = async (query: Record<string, string> = {}): Promise<Data> => {
        const answer = await r.call('GET', '/plan/quarters', { query });
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(QuartersView.safeParse(answer.body.data).error?.issues ?? []).toEqual([]);
        return answer.body.data as Data;
      };
      const inQuarters = (data: Data): string[] => [...new Set(data.quarters.flatMap((quarter) => quarter.projects.map((project) => project.key)))];
      const all = await read();
      expect(inQuarters(all)).toEqual(['has-a-start']);
      expect(all.noStart).toHaveLength(1);
      expect(all.noStart[0]).toMatchObject({ key: 'has-no-start', missing: ['start', 'allocation'], sizeText: 'XS · 5 days' });
      expect(all.noStart[0]?.items.map((item) => item.refType)).toEqual(['milestones']);
      for (const member of ['schedule', 'status', 'start', 'finish']) expect(all.noStart[0]).not.toHaveProperty(member);
      expect((await read({ from: '2028-01', to: '2028-12' })).noStart.map((project) => project.key)).toEqual(['has-no-start']);
      expect((await read({ q: 'has-a-start' })).noStart).toEqual([]);

      const now = (await r.call('GET', '/projects/has-no-start')).body.data;
      expect((await r.call('PATCH', '/projects/has-no-start', { ifMatch: now.version, body: { startDate: '2027-01-04' } })).status).toBe(200);
      const after = await read();
      expect(after.noStart).toEqual([]);
      expect(inQuarters(after)).toContain(plan.key);
    } finally {
      await r.close();
    }
  }, 60_000);

  it('OWN-D75 [api] a restricted project with no start date is not listed for a reader who may not see it', async () => {
    const r = await refApp({ label: 'p4hidden' });
    try {
      await makeProject(r, { key: 'open-no-start' });
      await makeProject(r, { key: 'closed-no-start', visibility: 'restricted' });
      const keys = async (query: Record<string, string>): Promise<string[]> => ((await r.call('GET', '/plan/quarters', { query })).body.data as Data).noStart.map((project) => project.key);
      expect((await keys({})).sort()).toEqual(['closed-no-start', 'open-no-start']);
      expect(await keys({ audience: 'presentation' })).toEqual(['open-no-start']);
    } finally {
      await r.close();
    }
  }, 60_000);
});
