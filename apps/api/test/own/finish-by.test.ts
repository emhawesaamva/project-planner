// R3-ASSIST (OWN-D145): `plan.finishBy` and `preview_finish_by` through the API: what they answer, that the answers do what they say once they are written, and
// that nothing is written by asking. Synthetic data only. The test clock's today is 2026-12-04.
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { AS_NOBODY, AS_VIEWER, asPlanner, refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { fixtureApp, makeProject } from '../support/projects.ts';
import { startHarness, textOf } from '../p12/harness.ts';

afterAll(dropTestDbs);

const REASON = 'A finish date for a test.';
const ask = (r: Ref, key: string, date: string, headers?: Record<string, string>) => r.call('GET', `/plan/projects/${key}/finish-by`, { query: { date }, ...(headers ? { headers } : {}) });
const stored = async (r: Ref): Promise<string> => JSON.stringify(await Promise.all(['projects', 'milestones', 'waits', 'tasks', 'assignments', 'auditLog', 'changeSets', 'changeFeed'].map((name) => r.db.collection(name).find({}).sort({ _id: 1 }).toArray())));
const endOf = async (r: Ref, key: string): Promise<string | null> => (await r.call('GET', `/plan/projects/${key}`)).body.data.schedule.finish;
const ok = async (call: ReturnType<Ref['call']>, status = 201) => { const made = await call; expect(made.status, JSON.stringify(made.body)).toBe(status); return made.body.data; };

describe('plan.finishBy (R3-ASSIST)', () => {
  it('P05-AC-37 [api] Alpha by 2027-02-19 is held by Go-live for people and scope while an earlier start takes it along; by 2027-03-31 it already finishes; the event Eta, the closed Theta and Zeta without an allocation are 422 in words; nothing is written and no operation comes with an answer', async () => {
    const r = await fixtureApp('assist37');
    const was = await stored(r);
    const alpha = (await ask(r, 'alpha-upgrade', '2027-02-19')).body.data;
    expect(alpha).toMatchObject({ finish: '2027-02-25', already: false, heldBy: [{ kind: 'milestone', name: 'Go-live', date: '2027-02-24' }], morePeople: { possible: false, reason: 'held' }, lessScope: { possible: false, reason: 'held' }, earlierStart: { possible: true, startDate: '2027-01-26', finish: '2027-02-19' } });
    expect(Object.keys(alpha)).not.toContain('operations');
    expect((await ask(r, 'alpha-upgrade', '2027-03-31')).body.data).toMatchObject({ already: true, heldBy: [], morePeople: null, lessScope: null, earlierStart: null });
    for (const [key, reason, words] of [['eta-reporting', 'event', 'entered by hand'], ['theta-legacy-retire', 'closed', 'is closed'], ['iota-chat-pilot', 'closed', 'is closed'], ['zeta-portal-refresh', 'no_schedule', 'people with an allocation'], ['kappa-vendor-review', 'no_schedule', 'a start date, a size and people with an allocation']] as const) {
      const refused = await ask(r, key, '2027-06-30');
      expect(refused.status, key).toBe(422);
      expect(refused.body.errors[0], key).toMatchObject({ code: 'project.finish_by_unavailable', params: { reason } });
      expect(refused.body.errors[0].message, key).toContain(words);
    }
    for (const date of ['2027-02-30', 'soon', '']) expect((await ask(r, 'alpha-upgrade', date)).status, date).toBe(422);
    expect((await r.call('GET', '/plan/projects/alpha-upgrade/finish-by', { query: { date: '2027-02-19', target: '2027-02-19' } })).body.errors[0].code).toBe('unknown_parameter');
    expect((await ask(r, 'no-such-project', '2027-02-19')).status).toBe(404);
    expect(await stored(r)).toBe(was);
  });

  it('OWN-D145-AC-07 [api] it needs a signed-in caller, a viewer may ask, asOf is the planner\'s, and a restricted project answers a caller without access exactly as an unknown one does', async () => {
    const r = await fixtureApp('assistauth');
    expect((await ask(r, 'alpha-upgrade', '2027-02-19', AS_NOBODY)).status).toBe(401);
    expect((await ask(r, 'alpha-upgrade', '2027-02-19', AS_VIEWER)).body.data).toEqual((await ask(r, 'alpha-upgrade', '2027-02-19')).body.data);
    const dated = { date: '2027-02-26', asOf: '2027-02-17' };
    expect((await r.call('GET', '/plan/projects/alpha-upgrade/finish-by', { query: dated })).body).toMatchObject({ data: { anchor: '2027-02-17' }, meta: { today: '2027-02-17' } });
    expect((await r.call('GET', '/plan/projects/alpha-upgrade/finish-by', { query: dated, headers: AS_VIEWER })).status).toBe(403);
    expect((await ask(r, 'restricted-delta', '2026-12-18')).status).toBe(200);
    for (const headers of [AS_VIEWER, asPlanner()]) {
      const [hidden, unknown] = [await ask(r, 'restricted-delta', '2026-12-18', headers), await ask(r, 'no-such-project', '2026-12-18', headers)];
      expect(hidden.status).toBe(404);
      expect({ ...hidden.body, instance: '', requestId: '' }).toEqual({ ...unknown.body, instance: '', requestId: '' });
    }
  });

  it('OWN-D145-AC-08 [api] the scope and the start it answers, written through `changes.apply`, end the project on the day it named, with a wait and an open milestone carried by the start; one undo puts each back', async () => {
    const r = await refApp({ label: 'assistapply' });
    try {
      const person: { id: string } = await ok(r.call('POST', '/people', { body: { name: 'Avery', kind: 'team', capacity: [{ from: '2026-12-01', percent: 80 }, { from: '2027-02-08', percent: 60 }] } }));
      const project = await makeProject(r, { startDate: '2027-01-25', sizeDays: 14 });
      await ok(r.call('POST', `/projects/${project.key}/assignments`, { body: { personId: person.id, allocationPercent: 50 } }));
      await ok(r.call('POST', `/projects/${project.key}/milestones`, { body: { name: 'Half way', date: '2027-02-17' } }));
      await ok(r.call('POST', `/projects/${project.key}/waits`, { body: { name: 'A review', startDate: '2027-02-01', days: 3 } }));
      const date = '2027-02-26';
      const now = await endOf(r, project.key);
      const write = async (operations: (version: number) => unknown[], finish: string): Promise<void> => {
        const { version } = (await r.call('GET', `/projects/${project.key}`)).body.data as { version: number };
        const preview = await r.call('POST', '/changes/preview', { token: true, body: { reason: REASON, operations: operations(version) } });
        expect(preview.body.data, JSON.stringify(preview.body.data?.errors)).toMatchObject({ valid: true, impact: { finishChanges: [{ projectKey: project.key, before: now, after: finish }] } });
        const applied = await r.call('POST', '/changes', { token: true, body: { reason: REASON, operations: operations(version), previewHash: preview.body.data.previewHash } });
        expect(applied.status, JSON.stringify(applied.body)).toBe(201);
        expect(await endOf(r, project.key)).toBe(finish);
        expect(finish <= date).toBe(true);
        expect((await ask(r, project.key, date)).body.data).toMatchObject({ already: true, finish });
        const undone = await r.call('POST', `/changes/${applied.body.changeSetId}/undo`, { token: true, body: { reason: REASON } });
        expect(undone.status, JSON.stringify(undone.body)).toBeLessThan(300);
        expect(await endOf(r, project.key)).toBe(now);
      };
      const { lessScope, earlierStart } = (await ask(r, project.key, date)).body.data;
      expect([lessScope.possible, earlierStart.possible]).toEqual([true, true]);
      await write((expectedVersion) => [{ op: 'update', entity: 'projects', id: project.id, expectedVersion, data: { sizeDays: lessScope.sizeDays } }], lessScope.finish);
      await write((expectedVersion) => [{ op: 'update', entity: 'projects', id: project.id, expectedVersion, data: { startDate: earlierStart.startDate } }], earlierStart.finish);
    } finally {
      await r.close();
    }
  });

  it('OWN-D145-AC-09 [mcp] preview_finish_by gives the three answers as REST does with a short text that names no milestone, needs a date, refuses an event in words and writes nothing', async () => {
    const h = await startHarness('assistmcp');
    try {
      const client = await h.connect();
      const count = async () => Promise.all(['auditLog', 'changeSets', 'projects'].map((name) => h.db.collection(name).countDocuments()));
      const was = await count();
      const call = (args: Record<string, unknown>) => client.callTool({ name: 'preview_finish_by', arguments: args });
      const held = await call({ projectRef: 'alpha-upgrade', date: '2027-02-19' });
      expect(held.isError ?? false, textOf(held)).toBe(false);
      expect((held.structuredContent as { data: unknown }).data).toMatchObject({ heldBy: [{ name: 'Go-live' }], morePeople: { possible: false, reason: 'held' } });
      expect(textOf(held)).toBe('preview finish by: Finishes 2027-02-25. To finish by 2027-02-19, one of these: more people: not possible, a dated milestone or a wait ends after that date (heldBy); less scope: not possible, a dated milestone or a wait ends after that date (heldBy); earlier start: 2027-01-26 instead of 2027-02-01, its open dated milestones and waits moving along. As of 2026-12-04.');
      expect(textOf(held)).not.toContain('Go-live');
      const already = await call({ projectRef: 'alpha-upgrade', date: '2027-03-31' });
      expect(textOf(already)).toContain('already finishes by 2027-03-31');
      const slipped = await call({ projectRef: 'alpha-upgrade', date: '2027-02-26', asOf: '2027-02-17' });
      expect(textOf(slipped)).toMatch(/more people: [\d.]+ instead of 0\.56, which the people on it can(not)? give within 110%; less scope: 4\.48 days left instead of 10; earlier start: not possible, the work left is already counted from today/);
      expect(textOf(slipped)).not.toMatch(/\blate\b|spare|deadline/i);
      const none = await call({ projectRef: 'alpha-upgrade' }); // it has a deadline: that is not read
      expect(none.isError).toBe(true);
      expect(none.structuredContent).toMatchObject({ code: 'validation', errors: [{ path: 'date' }] });
      const event = await call({ projectRef: 'eta-reporting', date: '2027-06-30' });
      expect(event.structuredContent).toMatchObject({ code: 'validation', errors: [{ code: 'project.finish_by_unavailable' }] });
      expect((await call({ projectRef: 'no-such-project', date: '2027-06-30' })).structuredContent).toMatchObject({ code: 'not_found' });
      expect(await count()).toEqual(was);
      const guide = await client.callTool({ name: 'get_guide', arguments: {} });
      expect(JSON.stringify(guide.structuredContent)).toContain('call preview_finish_by with that date');
    } finally {
      await h.close();
    }
  });
});
