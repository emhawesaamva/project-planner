// OWN-D163: the preview says when the work ends later while a milestone or a wait holds the End date (`impact.workEndChanges`), over REST and in the text of a
// dry run of the connector. Nothing is written. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Client } from '@modelcontextprotocol/client';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';
import { startHarness, textOf } from '../p12/harness.ts';
import type { Harness } from '../p12/harness.ts';
import { fixedClock } from '../../src/services/clock.ts';

const REASON = 'Avery is needed elsewhere.';
const ok = (response: { status: number; body: unknown }, status = 201) => expect(response.status, JSON.stringify(response.body)).toBe(status);

describe('OWN-D163 the end of the work in a preview', () => {
  it('OWN-D163-AC-06 [api] 100% cut to 30% under a later milestone: finishChanges is empty and workEndChanges names the project, the end of the work before and after, the End date and the working days left; far from it, or with an End date that moves, nothing is listed', async () => {
    const r = await refApp({ label: 'own163', clock: fixedClock(new Date('2026-12-21T12:00:00Z')) });
    try {
      const person = await r.call('POST', '/people', { body: { name: 'Avery', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] } });
      ok(person);
      // 10 days from Mon 01-04: at 100% to Fri 01-15, at 30% to Mon 02-22 (01-18 and 02-15 are holidays)
      const p = await makeProject(r, { type: 'work', startDate: '2027-01-04', sizeDays: 10 });
      const made = await r.call('POST', `/projects/${p.key}/assignments`, { body: { personId: person.body.data.id, allocationPercent: 100 } });
      ok(made);
      const milestone = await r.call('POST', `/projects/${p.key}/milestones`, { body: { name: 'Go-live', date: '2027-02-26' } });
      ok(milestone);
      const preview = async (extra: Record<string, unknown>[] = [], allocationPercent = 30) => {
        const operations = [{ op: 'update', entity: 'assignments', id: made.body.data.id, expectedVersion: made.body.data.version, data: { allocationPercent } }, ...extra];
        const answer = await r.call('POST', '/changes/preview', { body: { reason: REASON, operations } });
        ok(answer, 200);
        return answer.body.data.impact as { finishChanges: unknown[]; workEndChanges: unknown[] };
      };
      const cut = await preview();
      expect(cut.finishChanges).toEqual([]);
      expect(cut.workEndChanges).toEqual([{ projectId: p.id, projectKey: p.key, before: '2027-01-15', after: '2027-02-22', endDate: '2027-02-26', workingDaysLeft: 4 }]);
      expect((await preview([], 80)).workEndChanges).toEqual([]); // to 01-21: weeks before the End date
      const gone = await preview([{ op: 'delete', entity: 'milestones', id: milestone.body.data.id, expectedVersion: milestone.body.data.version }]);
      expect(gone.finishChanges).toHaveLength(1);
      expect(gone.workEndChanges).toEqual([]);
      expect((await r.call('GET', `/assignments/${made.body.data.id}`)).body.data.allocationPercent).toBe(100); // nothing was written
    } finally { await r.close(); }
  });
});

describe('OWN-D163 over MCP', () => {
  let h: Harness;
  let client: Client;
  beforeAll(async () => { h = await startHarness('own163mcp'); client = await h.connect(); });
  afterAll(async () => { await h.close(); await dropTestDbs(); });

  it('OWN-D163-AC-07 [mcp] the dry run lists the project and its text says that the work ends later while the End date stays, without a name; with nothing listed, no sentence', async () => {
    type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- tool results are asserted structurally
    const call = async (name: string, args: Record<string, unknown>): Promise<{ data: Body; text: string }> => {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError === true, JSON.stringify(result.structuredContent)).toBe(false);
      return { data: (result.structuredContent as Body).data as Body, text: textOf(result) };
    };
    const reason = 'Owner asked for this on 2026-12-28';
    const project = (await call('create_project', { key: 'mcp-work-end', title: 'Quillfeather Move', startDate: '2027-01-04', sizeDays: 10, reason })).data;
    const person = ((await call('list_people', { limit: 50 })).data as Body[]).find((one) => one.kind === 'team') as Body;
    const change = (percent: number, dryRun: boolean) => call('set_assignment', { projectRef: project.id, personId: person.id, allocationPercent: percent, reason, dryRun });
    await change(100, false);
    const end = (await call('size_project', { projectRef: project.id })).data.schedule.effortFinish as string;
    const slower = (await change(50, true)).data.impact.finishChanges[0].after as string;
    await call('create_milestone', { projectRef: project.id, name: 'Go-live', date: slower, reason });
    const cut = await change(50, true);
    expect(cut.data.impact.finishChanges).toEqual([]);
    expect(cut.data.impact.workEndChanges).toEqual([{ projectId: project.id, projectKey: 'mcp-work-end', before: end, after: slower, endDate: slower, workingDaysLeft: 0 }]);
    expect(cut.text).toContain('finishChanges lists 0 projects. workEndChanges lists 1 project whose work ends later (or has no end any more) while the End date stays.');
    expect(cut.text).not.toContain('Quillfeather');
    expect((await change(100, true)).text).not.toContain('workEndChanges');
  });
});
