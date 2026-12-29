// OWN-D169: `impact.finishChanges` says whether each project had and has a schedule, so that a day that stands in for an End date is never told as one.
// Nothing is written by the previews. Synthetic data only.
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';
import { fixedClock } from '../../src/services/clock.ts';

const REASON = 'Avery leaves the team.';
afterAll(dropTestDbs);

interface Change { projectKey: string; before: string | null; after: string | null; hadSchedule: boolean; hasSchedule: boolean }

describe('OWN-D169 the day that stands in for an End date', () => {
  it('OWN-D169-AC-01 [api] a project that gets a person had no schedule; one whose only person is set to Inactive has none after; a start date moved without a Scope has none on either side; a plain move has both', async () => {
    const r = await refApp({ label: 'own169', clock: fixedClock(new Date('2026-12-21T12:00:00Z')) });
    try {
      const made = async (path: string, body: Record<string, unknown>) => {
        const answer = await r.call('POST', path, { body });
        expect(answer.status, JSON.stringify(answer.body)).toBe(201);
        return answer.body.data as { id: string; version: number };
      };
      const preview = async (operation: Record<string, unknown>): Promise<Change[]> => {
        const answer = await r.call('POST', '/changes/preview', { body: { reason: REASON, operations: [operation] } });
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(answer.body.data.valid, JSON.stringify(answer.body.data.errors)).toBe(true);
        return answer.body.data.impact.finishChanges as Change[];
      };
      const avery = await made('/people', { name: 'Avery', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
      const p = await makeProject(r, { type: 'work', startDate: '2027-01-04', sizeDays: 10 });
      const add = { op: 'create', entity: 'assignments', data: { projectId: p.id, personId: avery.id, allocationPercent: 100 } };
      expect(await preview(add)).toEqual([{ projectId: p.id, projectKey: p.key, before: '2027-01-04', after: '2027-01-15', hadSchedule: false, hasSchedule: true }]); // the first day is the start date

      const row = await made(`/projects/${p.key}/assignments`, { personId: avery.id, allocationPercent: 100 });
      expect(await preview({ op: 'update', entity: 'assignments', id: row.id, expectedVersion: row.version, data: { allocationPercent: 50 } })).toMatchObject([{ before: '2027-01-15', hadSchedule: true, hasSchedule: true }]);
      expect(await preview({ op: 'update', entity: 'people', id: avery.id, expectedVersion: avery.version, data: { active: false } })).toEqual([{ projectId: p.id, projectKey: p.key, before: '2027-01-15', after: '2027-01-04', hadSchedule: true, hasSchedule: false }]);

      // a milestone on the day holds the stand-in where the End date is: listed all the same, with two equal days
      const held = await makeProject(r, { type: 'work', startDate: '2027-01-04', sizeDays: 10 });
      await made(`/projects/${held.key}/milestones`, { name: 'Go-live', date: '2027-02-26' });
      const blake = await made('/people', { name: 'Blake', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
      const same = { projectId: held.id, projectKey: held.key, before: '2027-02-26', after: '2027-02-26' };
      expect(await preview({ op: 'create', entity: 'assignments', data: { projectId: held.id, personId: blake.id, allocationPercent: 100 } })).toEqual([{ ...same, hadSchedule: false, hasSchedule: true }]);
      const his = await made(`/projects/${held.key}/assignments`, { personId: blake.id, allocationPercent: 100 });
      expect(await preview({ op: 'update', entity: 'assignments', id: his.id, expectedVersion: his.version, data: { role: 'Lead' } })).toEqual([]);
      expect(await preview({ op: 'delete', entity: 'assignments', id: his.id, expectedVersion: his.version })).toEqual([{ ...same, hadSchedule: true, hasSchedule: false }]);

      const empty = await makeProject(r, { type: 'work', startDate: '2027-01-04', sizeDays: null });
      const now = (await r.call('GET', `/projects/${empty.key}`)).body.data as { version: number };
      expect(await preview({ op: 'update', entity: 'projects', id: empty.id, expectedVersion: now.version, data: { startDate: '2027-02-01' } })).toMatchObject([{ before: '2027-01-04', after: '2027-02-01', hadSchedule: false, hasSchedule: false }]);
    } finally { await r.close(); }
  });
});
