// P22 (OWN-D79): `project.no_start` is returned by the write that puts or leaves a project without a start date (a create, or a change of its start
// date, type or lifecycle), not by every later write to the project or to what it holds. The same rule for `project.closure_date_future`.
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';

afterAll(dropTestDbs);

interface Answer { status: number; body: { data: Record<string, unknown> & { id: string; version: number }; warnings: { code: string; message: string }[] } }
const codes = (answer: Answer): string[] => (answer.body.warnings ?? []).map((warning) => warning.code);
const NO_START = 'project.no_start';

describe('P22 (OWN-D79) the "no start date" warning is returned once', () => {
  it('OWN-D79 [api] the create returns it; edits of the title, brief, tags, health and size, and writes to its milestones, tasks, people, waits and dependencies do not', async () => {
    const r = await refApp({ label: 'p22once' });
    try {
      const created = (await r.call('POST', '/projects', { body: { key: 'no-start-once', title: 'No start once', lifecycle: 'active' } })) as Answer;
      expect(created.status).toBe(201);
      expect(codes(created)).toEqual([NO_START]);
      expect(created.body.warnings[0]?.message).toBe('The project has no start date, so it cannot be scheduled.');

      const version = async (): Promise<number> => (await r.call('GET', '/projects/no-start-once')).body.data.version as number;
      for (const body of [{ title: 'No start, renamed' }, { brief: 'A brief.' }, { tags: ['one'] }, { health: 'at-risk' }, { sizeDays: 5 }, { startDate: null, title: 'Start sent unchanged' }]) {
        const edit = (await r.call('PATCH', '/projects/no-start-once', { ifMatch: await version(), body })) as Answer;
        expect(edit.status, JSON.stringify(edit.body)).toBe(200);
        expect(codes(edit), JSON.stringify(body)).not.toContain(NO_START);
      }

      const person = (await r.call('POST', '/people', { body: { name: 'Pat Example', kind: 'team' } })) as Answer;
      expect(person.status, JSON.stringify(person.body)).toBe(201);
      const other = (await r.call('POST', '/projects', { body: { key: 'no-start-target', title: 'Target', startDate: '2027-02-01' } })) as Answer;
      const children: [string, Record<string, unknown>][] = [
        ['milestones', { name: 'First', date: '2027-03-01' }],
        ['tasks', { name: 'Build', effortDays: 2 }], // clears the entered size: the project document itself is written by this change set
        ['assignments', { personId: person.body.data.id, allocationPercent: 50 }],
        ['waits', { name: 'Vendor', startDate: '2027-03-02', days: 3 }],
        ['dependencies', { title: 'Needs the target', type: 'project', target: { projectId: other.body.data.id } }],
      ];
      for (const [path, body] of children) {
        const write = (await r.call('POST', `/projects/no-start-once/${path}`, { body })) as Answer;
        expect(write.status, `${path} ${JSON.stringify(write.body)}`).toBe(201);
        expect(codes(write), path).not.toContain(NO_START);
      }
      // the dry run says what the write will say
      const id = created.body.data.id;
      const preview = async (data: Record<string, unknown>): Promise<string[]> => {
        const answer = await r.call('POST', '/changes/preview', { body: { operations: [{ op: 'update', entity: 'projects', id, expectedVersion: await version(), data }] } });
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        return ((answer.body.data.warnings ?? answer.body.warnings) as { code: string }[]).map((warning) => warning.code);
      };
      expect(await preview({ title: 'Previewed' })).not.toContain(NO_START);
      expect(await preview({ lifecycle: 'paused' })).toContain(NO_START);
      // the condition still stands where it is read: the schedule notes and the summary
      const notes = (await r.call('GET', '/plan/schedule-notes')).body.data.notes as { code: string; projectId: string }[];
      expect(notes.some((note) => note.code === 'finish.no_start' && note.projectId === id)).toBe(true);
      expect(JSON.stringify((await r.call('GET', '/plan/summary')).body)).toContain(NO_START);
    } finally {
      await r.close();
    }
  }, 60_000);

  it('OWN-D79 [api] a write that touches the fact returns it: the start date is cleared, the lifecycle changes, a closed project is reopened, an event becomes work', async () => {
    const r = await refApp({ label: 'p22touch' });
    try {
      const made = (await r.call('POST', '/projects', { body: { key: 'touch-start', title: 'Touch start', startDate: '2027-02-01' } })) as Answer;
      expect(codes(made)).not.toContain(NO_START);
      let version = made.body.data.version;
      const patch = async (body: Record<string, unknown>, key = 'touch-start'): Promise<Answer> => {
        const answer = (await r.call('PATCH', `/projects/${key}`, { ifMatch: version, body })) as Answer;
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        version = answer.body.data.version;
        return answer;
      };
      expect(codes(await patch({ startDate: null }))).toContain(NO_START);
      expect(codes(await patch({ title: 'Touch start 2' }))).not.toContain(NO_START);
      expect(codes(await patch({ lifecycle: 'active' }))).toContain(NO_START);
      expect(codes(await patch({ startDate: '2027-02-01' }))).not.toContain(NO_START);
      expect(codes(await patch({ startDate: null }))).toContain(NO_START);
      expect(codes(await patch({ lifecycle: 'deferred', closure: { date: '2026-11-02' } }))).not.toContain(NO_START); // outside the plan
      expect(codes(await patch({ lifecycle: 'active' }))).toContain(NO_START);

      const event = (await r.call('POST', '/projects', { body: { key: 'touch-event', title: 'Touch event', type: 'event', startDate: '2027-02-01', finishDate: '2027-02-02' } })) as Answer;
      expect(event.status, JSON.stringify(event.body)).toBe(201);
      version = event.body.data.version;
      expect(codes(await patch({ type: 'work', startDate: null, finishDate: null }, 'touch-event'))).toContain(NO_START);
    } finally {
      await r.close();
    }
  }, 60_000);

  it('OWN-D79 [api] project.closure_date_future follows the same rule: on the close and on a change of the closure date, not on a later edit', async () => {
    const r = await refApp({ label: 'p22close' });
    try {
      const FUTURE = 'project.closure_date_future';
      const made = (await r.call('POST', '/projects', { body: { key: 'close-ahead', title: 'Close ahead', lifecycle: 'active', startDate: '2026-01-05' } })) as Answer;
      const closed = (await r.call('POST', '/projects/close-ahead/complete', { ifMatch: made.body.data.version, body: { date: '2099-03-01' } })) as Answer;
      expect(codes(closed)).toContain(FUTURE);
      const titled = (await r.call('PATCH', '/projects/close-ahead', { ifMatch: closed.body.data.version, body: { title: 'Closed ahead' } })) as Answer;
      expect(titled.status).toBe(200);
      expect(codes(titled)).not.toContain(FUTURE);
      const moved = (await r.call('PATCH', '/projects/close-ahead', { ifMatch: titled.body.data.version, body: { closure: { date: '2099-04-01' } } })) as Answer;
      expect(codes(moved)).toContain(FUTURE);
    } finally {
      await r.close();
    }
  }, 60_000);
});
