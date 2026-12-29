import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { etagOf, refApp } from '../support/ref.ts';
import { keyOf, makeProject } from '../support/projects.ts';

afterAll(dropTestDbs);

describe('project validation', () => {
  it('P03-AC-01 [api] create and update validation: key rules, duplicates, title, plan name, rank (a plain whole number), size and remaining days, kind rules, references, derived keys', async () => {
    const r = await refApp({ label: 'p3val' });
    try {
      const post = (body: Record<string, unknown>) => r.call('POST', '/projects', { body });
      const first = async (body: Record<string, unknown>) => {
        const response = await post(body);
        return { status: response.status, error: response.body.errors?.[0] as { code: string; path: string } | undefined, code: response.body.code as string };
      };

      // key: kebab-case, 3 to 64, not reserved
      for (const key of ['Ab', 'ab', 'UPPER-case', 'under_score', 'double--dash', '-lead', 'trail-', 'new', 'compact-ranks', 'a'.repeat(65)]) {
        const verdict = await first({ key, title: 'T' });
        expect(verdict.status, key).toBe(422);
        expect(verdict.error?.code, key).toBe('project.key_invalid');
      }
      // title is required
      expect((await post({ key: 'no-title-x' })).status).toBe(422);
      expect((await post({ title: 'No key' })).status).toBe(422);

      // a duplicate key: 409 with the code and path
      const alpha = await makeProject(r, { key: 'alpha-val', title: 'Alpha', rank: 1 });
      const duplicate = await post({ key: 'alpha-val', title: 'Other' });
      expect(duplicate.status).toBe(409);
      expect(duplicate.body.code).toBe('duplicate');
      expect(duplicate.body.errors[0]).toMatchObject({ code: 'project.key_duplicate', path: expect.stringContaining('key') });
      // a soft-deleted holder: still 409 duplicate, with no code and nothing that identifies the holder (V3)
      const gone = await makeProject(r, { key: 'gone-val', title: 'Gone' });
      expect((await r.call('DELETE', `/projects/${gone.id}`, { ifMatch: gone.version, query: { reason: 'Test delete.' } })).status).toBe(200);
      const hidden = await post({ key: 'gone-val', title: 'Reuse' });
      expect(hidden.status).toBe(409);
      expect(hidden.body.code).toBe('duplicate');
      expect(JSON.stringify(hidden.body)).not.toContain(gone.id);
      expect(hidden.body.errors[0].code).toBe('value_unavailable');
      expect(hidden.body.detail).toBe('That value is unavailable.');

      // the plan name is unique among in-plan projects (422), ranked or not (OWN-D22); a project outside the plan may share it
      const planDup = await first({ key: keyOf('plan'), title: 'ALPHA', rank: 2 });
      expect(planDup).toMatchObject({ status: 422, error: { code: 'project.plan_name_duplicate' } });
      expect(await first({ key: keyOf('plan'), title: 'Alpha' })).toMatchObject({ status: 422, error: { code: 'project.plan_name_duplicate' } });
      expect((await post({ key: keyOf('plan'), title: 'Alpha', lifecycle: 'cancelled', closure: { date: '2027-01-05', outcome: 'Dropped.' } })).status).toBe(201);

      // rank (OWN-D24): a positive whole number; nothing else is checked (not unique, no upper bound, any lifecycle)
      for (const rank of [0, -1, 1.5, '2']) expect((await post({ key: keyOf('rk'), title: 'Rk', rank })).status, String(rank)).toBe(422);
      expect((await post({ key: keyOf('rk'), title: 'Rk far', rank: 9 })).status).toBe(201);
      expect((await post({ key: keyOf('rk'), title: 'Rk same', rank: 9 })).status).toBe(201);
      expect((await post({ key: keyOf('rk'), title: 'Rk closed', lifecycle: 'complete', rank: 1, closure: { date: '2026-11-01' } })).status).toBe(201);

      // sizeDays: above 0, at most 10000, at most 3 decimals
      for (const sizeDays of [0, -3, 10001]) expect((await post({ key: keyOf('sz'), title: 'Sz', sizeDays })).status, String(sizeDays)).toBe(422);
      expect(await first({ key: keyOf('sz'), title: 'Sz', sizeDays: 1.2345 })).toMatchObject({ status: 422, error: { code: 'value.precision_exceeded' } });
      expect((await post({ key: keyOf('sz'), title: 'Sz ok', sizeDays: 12.125 })).status).toBe(201);

      // remainingDays: 0..sizeDays; remainingAsOf is server-set (today) and never accepted
      expect(await first({ key: keyOf('rm'), title: 'Rm', sizeDays: 10, remainingDays: 11 })).toMatchObject({ status: 422, error: { code: 'project.remaining_exceeds_size' } });
      expect((await post({ key: keyOf('rm'), title: 'Rm', sizeDays: 10, remainingDays: 4, remainingAsOf: '2026-01-01' })).status).toBe(422);
      const remaining = await post({ key: keyOf('rm'), title: 'Rm ok', sizeDays: 10, remainingDays: 4 });
      expect(remaining.status).toBe(201);
      expect(remaining.body.data).toMatchObject({ remainingDays: 4, remainingAsOf: '2026-12-04' });

      // kind rules
      expect(await first({ key: keyOf('kd'), title: 'Kd', type: 'work', finishDate: '2027-02-01' })).toMatchObject({ status: 422, error: { code: 'project.finish_not_enterable' } });
      expect(await first({ key: keyOf('kd'), title: 'Ev', type: 'event', startDate: '2027-02-01' })).toMatchObject({ status: 422, error: { code: 'project.event_dates_required' } });
      expect(await first({ key: keyOf('kd'), title: 'Ev', type: 'event', startDate: '2027-02-01', finishDate: '2027-02-02', sizeDays: 3 })).toMatchObject({ status: 422, error: { code: 'project.event_has_size' } });
      expect(await first({ key: keyOf('kd'), title: 'Ev', type: 'event', startDate: '2027-02-05', finishDate: '2027-02-01' })).toMatchObject({ status: 422, error: { code: 'project.dates_inverted' } });
      expect((await post({ key: keyOf('kd'), title: 'Event ok', type: 'event', startDate: '2027-02-01', finishDate: '2027-02-02' })).status).toBe(201);

      // references: an unknown goal or group
      const unknownGoal = await post({ key: keyOf('rf'), title: 'Rf', goalIds: ['gol_01JD5K8Q2M7R4T9W3XAB6C0DEF'] });
      expect(unknownGoal.status).toBe(422);
      const unknownGroup = await post({ key: keyOf('rf'), title: 'Rf', groupId: 'grp_01JD5K8Q2M7R4T9W3XAB6C0DEF' });
      expect(unknownGroup.status).toBe(422);

      // closure kind must match the lifecycle
      const open = await makeProject(r, { title: 'To close', lifecycle: 'active' });
      const mismatch = await r.call('PATCH', `/projects/${open.id}`, { ifMatch: open.version, body: { lifecycle: 'complete', closure: { date: '2026-12-01', kind: 'cancelled' } } });
      expect(mismatch.status).toBe(422);

      // derived and retired values are unknown keys (DM-008, V5)
      for (const key of ['size', 'effort', 'deadline', 'schedule', 'finish', 'ownerIds', 'share', 'datesPinned']) {
        const response = await post({ key: keyOf('dv'), title: 'Dv', [key]: 1 });
        expect(response.status, key).toBe(422);
        expect(response.body.errors.map((e: { code: string }) => e.code), key).toContain('unrecognized_keys');
      }

      // update: the same rules, one change set, ETag
      const read = await r.call('GET', `/projects/${alpha.key}`);
      expect(read.status).toBe(200);
      const version = etagOf(read.headers);
      const bad = await r.call('PATCH', `/projects/${alpha.key}`, { ifMatch: version, body: { sizeDays: 5, remainingDays: 6 } });
      expect(bad.status).toBe(422);
      expect(bad.body.errors[0].code).toBe('project.remaining_exceeds_size');
      const good = await r.call('PATCH', `/projects/${alpha.key}`, { ifMatch: version, body: { title: 'Alpha prime' } });
      expect(good.status).toBe(200);
      expect(etagOf(good.headers)).toBe(version + 1);
    } finally {
      await r.close();
    }
  }, 60_000);

  it('P03-AC-02 [api] the project warnings are returned on the write that causes them and never block it', async () => {
    const r = await refApp({ label: 'p3warn' });
    try {
      const codes = (body: { warnings: { code: string }[] }): string[] => body.warnings.map((warning) => warning.code).sort();
      // a ranked work project without a start date: project.no_start (and no warning for a missing brief, OWN-D29), on a 201
      const created = await r.call('POST', '/projects', { body: { key: 'warn-one', title: 'Warn one', lifecycle: 'active', rank: 1 } });
      expect(created.status).toBe(201);
      expect(codes(created.body)).toEqual(['project.no_start']);
      expect(created.body.warnings[0]).toMatchObject({ severity: 'warning', entity: 'projects' });
      // OWN-D29: an unranked project in the plan (lifecycle proposed) raises it too
      const unranked = await r.call('POST', '/projects', { body: { key: 'warn-two', title: 'Warn two' } });
      expect(unranked.body.data.lifecycle).toBe('proposed');
      expect(codes(unranked.body)).toEqual(['project.no_start']);
      // a project outside the plan (deferred, no start date) raises none
      const third = await r.call('POST', '/projects', { body: { key: 'warn-three', title: 'Warn three' } });
      const outside = await r.call('POST', '/projects/warn-three/defer', { ifMatch: third.body.data.version, body: { date: '2026-11-02' } });
      expect(outside.status).toBe(200);
      expect(codes(outside.body)).toEqual([]);
      // filling it in clears it on the next write
      const fixed = await r.call('PATCH', '/projects/warn-one', { ifMatch: created.body.data.version, body: { startDate: '2027-01-04', brief: 'Something.' } });
      expect(fixed.status).toBe(200);
      expect(codes(fixed.body)).toEqual([]);

      // closing with a date after today: project.closure_date_future, and the write still succeeds
      const closed = await r.call('POST', '/projects/warn-one/complete', { ifMatch: fixed.body.data.version, body: { date: '2027-03-01' } });
      expect(closed.status).toBe(200);
      expect(codes(closed.body)).toContain('project.closure_date_future');
      expect(closed.body.data).toMatchObject({ lifecycle: 'complete', rank: 1, closure: { date: '2027-03-01' } });
    } finally {
      await r.close();
    }
  });

  it('P03-AC-27 [api] on a closed project closure.date and closure.outcome may be edited; server-set keys are rejected; compact rows carry id and version', async () => {
    const r = await refApp({ label: 'p3closed' });
    try {
      const made = await makeProject(r, { key: 'closed-edit', title: 'Closed edit', lifecycle: 'active' });
      const closed = await r.call('POST', `/projects/${made.key}/complete`, { ifMatch: made.version, body: { date: '2026-11-20', outcome: 'Done.' } });
      expect(closed.status).toBe(200);
      let version = etagOf(closed.headers);
      const edit = await r.call('PATCH', `/projects/${made.key}`, { ifMatch: version, body: { closure: { date: '2026-11-25', outcome: 'Done and handed over.' } } });
      expect(edit.status).toBe(200);
      expect(edit.body.data.closure).toMatchObject({ date: '2026-11-25', outcome: 'Done and handed over.', kind: 'complete', previousRank: null });
      version = etagOf(edit.headers);
      // the outcome is clearable, the date is required
      const cleared = await r.call('PATCH', `/projects/${made.key}`, { ifMatch: version, body: { closure: { outcome: null } } });
      expect(cleared.status).toBe(200);
      expect(cleared.body.data.closure.outcome).toBe('');
      version = etagOf(cleared.headers);
      expect((await r.call('PATCH', `/projects/${made.key}`, { ifMatch: version, body: { closure: { date: null } } })).status).toBe(422);

      // the server-set keys are refused with unrecognized_keys
      for (const body of [{ nextMilestoneNumber: 5 }, { previousKeys: [] }, { closure: { kind: 'cancelled' } }, { closure: { previousRank: 2 } }]) {
        const refused = await r.call('PATCH', `/projects/${made.key}`, { ifMatch: version, body });
        expect(refused.status, JSON.stringify(body)).toBe(422);
        expect(refused.body.errors.map((error: { code: string }) => error.code), JSON.stringify(body)).toContain('unrecognized_keys');
      }
      // nothing changed
      expect(etagOf((await r.call('GET', `/projects/${made.key}`)).headers)).toBe(version);

      // compact list rows carry id and version, so a client can write from them (API-176)
      const list = await r.call('GET', '/projects', { query: { inPlan: 'false', compact: 'true', lifecycle: 'complete' } });
      expect(list.status).toBe(200);
      const row = list.body.data.find((item: { id: string }) => item.id === made.id);
      expect(row).toMatchObject({ id: made.id, version });
    } finally {
      await r.close();
    }
  });
});
