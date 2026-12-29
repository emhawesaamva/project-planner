import { afterAll, describe, expect, it } from 'vitest';
import { ASSIGNMENT_ERROR_CODES, DEPENDENCY_ERROR_CODES } from '@pp/engine/internal';
import { dropTestDbs } from '../support/testdb.ts';
import { etagOf, refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';

afterAll(dropTestDbs);

const person = async (r: Ref, body: Record<string, unknown> = {}): Promise<string> => {
  const response = await r.call('POST', '/people', { body: { name: `Person ${Math.random().toString(36).slice(2, 8)}`, kind: 'team', capacity: [{ from: '2027-01-04', percent: 100 }], ...body } });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return response.body.data.id;
};
const codes = (response: { body: { errors?: { code: string }[] } }): string[] => (response.body.errors ?? []).map((e) => e.code);
const warned = (response: { body: { warnings?: { code: string }[] } }): string[] => (response.body.warnings ?? []).map((w) => w.code);
const assign = (r: Ref, key: string, body: Record<string, unknown>) => r.call('POST', `/projects/${key}/assignments`, { body });
const depend = (r: Ref, key: string, body: Record<string, unknown>) => r.call('POST', `/projects/${key}/dependencies`, { body });

describe('assignments, dependencies and external references (P4b)', () => {
  it('P04-AC-04 [api] assignment codes, allocation rules, a stakeholder assigned with no warning, null allocation, one assignment per person and upsert on the person', async () => {
    const r = await refApp({ label: 'p4a4' });
    try {
      const member = await person(r);
      const guest = await person(r, { kind: 'stakeholder', capacity: [] });
      const p = await makeProject(r, { type: 'work', startDate: '2027-01-04' });
      const bad = async (body: Record<string, unknown>, code: string) => {
        const response = await assign(r, p.key, body);
        expect(response.status, `${code}: ${JSON.stringify(response.body)}`).toBe(422);
        expect(codes(response), code).toContain(code);
      };
      await bad({ personId: 'per_00000000000000000000000000' }, 'assignment.person_unknown');
      await bad({ personId: member, allocationPercent: 100.1 }, 'assignment.allocation_invalid');
      await bad({ personId: member, allocationPercent: -1 }, 'assignment.allocation_invalid');
      await bad({ personId: member, allocationPercent: '10-20' }, 'assignment.allocation_invalid'); // a range is not a number
      await bad({ personId: member, allocationPercent: 12.34 }, 'assignment.allocation_invalid');
      expect(ASSIGNMENT_ERROR_CODES.length).toBe(3); // OWN-D128: the three codes of the dates are replaced by assignment.person_duplicate

      // 0 is legal, 100 is legal, null is "No allocation set"
      const zero = await assign(r, p.key, { personId: member, allocationPercent: 0 });
      expect(zero.status, JSON.stringify(zero.body)).toBe(201);
      expect(zero.body.data.allocationPercent).toBe(0);
      const second = await person(r);
      const none = await assign(r, p.key, { personId: second });
      expect(none.status).toBe(201);
      expect(none.body.data.allocationPercent).toBeNull();
      expect(none.body.data.sortOrder).toBeGreaterThan(zero.body.data.sortOrder);
      expect((await assign(r, p.key, { personId: await person(r), allocationPercent: 100 })).status).toBe(201);

      // OWN-D128: a person is on a project once
      await bad({ personId: member, allocationPercent: 20 }, 'assignment.person_duplicate');

      // an allocation on a stakeholder is stored and raises no warning (OWN-D151; before, OWN-D122: assignment.person_stakeholder)
      const stake = await assign(r, p.key, { personId: guest, allocationPercent: 20 });
      expect(stake.status).toBe(201);
      expect(stake.body.data.allocationPercent).toBe(20);
      expect(warned(stake)).toEqual([]);

      // upsert: the person's assignment, patch semantics
      const fourth = await person(r);
      const created = await r.call('PUT', `/projects/${p.key}/assignments`, { body: { personId: fourth, allocationPercent: 40, role: 'Lead' } });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const updated = await r.call('PUT', `/projects/${p.key}/assignments`, { body: { personId: fourth, role: 'Reviewer' } });
      expect(updated.status).toBe(200);
      expect(updated.body.data).toMatchObject({ id: created.body.data.id, allocationPercent: 40, role: 'Reviewer' }); // an omitted allocation keeps the stored one
      const cleared = await r.call('PUT', `/projects/${p.key}/assignments`, { body: { personId: fourth, allocationPercent: null } });
      expect(cleared.status).toBe(200);
      expect(cleared.body.data.allocationPercent).toBeNull();
      const open1 = await r.call('PUT', `/projects/${p.key}/assignments`, { body: { personId: guest, role: 'Sponsor' } });
      expect(open1.status).toBe(200);
      expect(open1.body.data.id).toBe(stake.body.data.id);
      // expectedVersion is checked when given
      const stale = await r.call('PUT', `/projects/${p.key}/assignments`, { body: { personId: guest, role: 'Again', expectedVersion: 1 } });
      expect(stale.status).toBe(409);

      // list filters, update, delete
      const withAllocation = await r.call('GET', `/projects/${p.key}/assignments`, { query: { hasAllocation: 'true' } });
      expect(withAllocation.body.data.every((row: { allocationPercent: number | null }) => row.allocationPercent !== null)).toBe(true);
      expect((await r.call('GET', `/projects/${p.key}/assignments`, { query: { personId: guest } })).body.data).toHaveLength(1);
      expect((await r.call('GET', '/assignments', { query: { personId: guest, projectId: p.id } })).body.data).toHaveLength(1);
      const patched = await r.call('PATCH', `/assignments/${none.body.data.id}`, { ifMatch: none.body.data.version, body: { allocationPercent: 55 } });
      expect(patched.status, JSON.stringify(patched.body)).toBe(200);
      const moved = await r.call('PATCH', `/assignments/${none.body.data.id}`, { ifMatch: etagOf(patched.headers), body: { projectId: (await makeProject(r)).id } });
      expect(moved.status).toBe(422);
      expect(codes(moved)).toContain('immutable_field');
      const gone = await r.call('DELETE', `/assignments/${none.body.data.id}`, { ifMatch: etagOf(patched.headers) });
      expect(gone.status).toBe(200);
      expect((await r.call('GET', `/assignments/${none.body.data.id}`)).status).toBe(404);

      // a person with assignments cannot be deleted (409 in_use), and `people.list include=counts` counts the open ones
      const counted = await r.call('GET', '/people', { query: { include: 'counts' } });
      expect(counted.body.data.find((row: { id: string }) => row.id === member).openAssignments).toBeGreaterThan(0);
      expect((await r.call('DELETE', `/people/${member}`, { ifMatch: 1 })).status).toBe(409);
    } finally {
      await r.close();
    }
  });

  it('assignments: a person without availability, or whose availability starts late, gets no person warning (OWN-D51 retired both) when assigned an allocation', async () => {
    const r = await refApp({ label: 'p4a4w' });
    try {
      const unset = await person(r, { capacity: [{ from: null, percent: null }] });
      const late = await person(r, { capacity: [{ from: '2027-09-01', percent: 100 }] });
      const p = await makeProject(r, { type: 'work', startDate: '2027-01-04', lifecycle: 'active', rank: 1 });
      expect(warned(await assign(r, p.key, { personId: unset, allocationPercent: 50 }))).not.toContain('person.capacity_not_set'); // OWN-D51: an unset capacity counts 100 %
      const second = await assign(r, p.key, { personId: late, allocationPercent: 50 });
      expect(warned(second)).not.toContain('person.capacity_starts_late'); // OWN-D51
    } finally {
      await r.close();
    }
  });

  it('P04-AC-05 [api] dependency codes, warnings, resolve, restricted target, event delete cascade', async () => {
    const r = await refApp({ label: 'p4a5' });
    try {
      const owner = await person(r);
      const p = await makeProject(r);
      const t = await makeProject(r, { lifecycle: 'deferred', closure: { date: '2027-01-05', outcome: 'Postponed.' } }); // OWN-D22: an unranked active project is in the plan, a deferred one is not
      const tm = await r.call('POST', `/projects/${t.key}/milestones`, { body: { name: 'Target milestone' } });
      const own = await r.call('POST', `/projects/${p.key}/milestones`, { body: { name: 'Own milestone' } });
      const bad = async (body: Record<string, unknown>, code: string) => {
        const response = await depend(r, p.key, body);
        expect(response.status, `${code}: ${JSON.stringify(response.body)}`).toBe(422);
        expect(codes(response), code).toContain(code);
      };
      await bad({ type: 'decision', title: '   ' }, 'dependency.title_required');
      await bad({ type: 'project', title: 'Missing', target: { projectId: 'prj_00000000000000000000000000' } }, 'dependency.target_not_found');
      await bad({ type: 'project', title: 'Self', target: { projectId: p.id } }, 'dependency.target_self');
      await bad({ type: 'vendor', title: 'Mismatch', target: { projectId: t.id } }, 'dependency.target_type_mismatch');
      await bad({ type: 'project', title: 'Wrong milestone', target: { projectId: t.id, milestoneId: own.body.data.id } }, 'dependency.target_not_found'); // the target milestone is not in the target project (DM-602)
      await bad({ type: 'decision', title: 'Foreign milestone', milestoneId: tm.body.data.id }, 'dependency.milestone_not_in_project');
      await bad({ type: 'decision', title: 'Window', window: { start: '2027-05-02', finish: '2027-05-01' } }, 'dependency.window_invalid');
      await bad({ type: 'decision', title: 'Day', needBy: '2027-02-30' }, 'dependency.date_invalid');
      await bad({ type: 'decision', title: 'Day', window: { start: '2027-13-01', finish: '2027-13-02' } }, 'dependency.date_invalid');
      // rules without a Part 4 code are `value.not_allowed` (P2-SI-6, P4b-D3); an unknown event is `reference_unresolved`
      await bad({ type: 'decision', title: 'Event on a decision', eventId: 'evt_00000000000000000000000000' }, 'value.not_allowed');
      await bad({ type: 'event', title: 'Unknown event', eventId: 'evt_00000000000000000000000000' }, 'reference_unresolved');
      await bad({ type: 'decision', title: 'Two owners', ownerId: owner, ownerText: 'Somebody' }, 'value.not_allowed');
      await bad({ type: 'decision', title: 'Dated resolution', resolvedOn: '2027-01-01' }, 'value.not_allowed');
      expect(DEPENDENCY_ERROR_CODES.length).toBe(7);

      // warnings: unresolved target (a target that is not in the plan)
      const ok = await depend(r, p.key, { type: 'project', title: 'Needs target', target: { projectId: t.id, milestoneId: tm.body.data.id }, milestoneId: own.body.data.id, needBy: '2027-03-01' });
      expect(ok.status, JSON.stringify(ok.body)).toBe(201);
      expect(warned(ok)).toEqual(expect.arrayContaining(['dependency.target_not_in_plan']));
      expect(ok.body.data.status).toBe('open');
      const unresolved = await depend(r, p.key, { type: 'project', title: 'No target yet' });
      expect(unresolved.status).toBe(201);
      expect(warned(unresolved)).toContain('dependency.target_unresolved');

      // a cycle between two projects warns
      const back = await depend(r, t.key, { type: 'project', title: 'Back again', target: { projectId: p.id } });
      expect(back.status, JSON.stringify(back.body)).toBe(201);
      expect(warned(back)).toContain('dependency.cycle');

      // resolve sets resolvedOn (today by default); OWN-D14 removed the dependency notes, so the `note` it used to append to them is no longer accepted
      const noted = await r.call('POST', `/dependencies/${ok.body.data.id}/resolve`, { ifMatch: ok.body.data.version, body: { note: 'Delivered.' } });
      expect(noted.status).toBe(422);
      const resolved = await r.call('POST', `/dependencies/${ok.body.data.id}/resolve`, { ifMatch: ok.body.data.version, body: {} });
      expect(resolved.status, JSON.stringify(resolved.body)).toBe(200);
      expect(resolved.body.data).toMatchObject({ status: 'resolved', resolvedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
      expect(resolved.body.data).not.toHaveProperty('notes');
      const dated = await r.call('PATCH', `/dependencies/${resolved.body.data.id}`, { ifMatch: etagOf(resolved.headers), body: { status: 'open' } });
      expect(dated.body.data).toMatchObject({ status: 'open', resolvedOn: null }); // section 21.4: leaving resolved clears the date
      const manual = await r.call('PATCH', `/dependencies/${resolved.body.data.id}`, { ifMatch: etagOf(dated.headers), body: { status: 'resolved', resolvedOn: '2026-11-15' } });
      expect(manual.body.data.resolvedOn).toBe('2026-11-15');
      const same = await r.call('POST', `/dependencies/${resolved.body.data.id}/resolve`, { ifMatch: etagOf(manual.headers), body: { resolvedOn: '2026-11-15' } });
      expect(same.status).toBe(200);
      expect(same.body.changeSetId).toBeNull(); // already resolved that day: a no-op

      // a restricted target is accepted with a warning and shown as "Restricted project" to a caller without access
      const hidden = await makeProject(r, { visibility: 'restricted' });
      const toHidden = await depend(r, p.key, { type: 'project', title: 'Waits on the hidden one', target: { projectId: hidden.id } });
      expect(toHidden.status, JSON.stringify(toHidden.body)).toBe(201);
      expect(warned(toHidden)).toContain('dependency.target_restricted');

      // filters of the reverse look-up
      const waiting = await r.call('GET', '/dependencies', { query: { targetProjectId: t.id } });
      expect(waiting.body.data.map((row: { id: string }) => row.id)).toEqual([ok.body.data.id]);
      expect((await r.call('GET', `/projects/${p.key}/dependencies`, { query: { type: 'project', status: 'open' } })).body.data.length).toBe(2);
      expect((await r.call('GET', `/projects/${p.key}/dependencies`, { query: { 'needBy.lte': '2027-03-01' } })).body.data).toHaveLength(1);
      expect((await r.call('GET', `/projects/${p.key}/dependencies`, { query: { sort: 'needBy' } })).body.data[0].id).toBe(ok.body.data.id);

      // an event dependency mirrors an event; deleting the event keeps the dates as the window (the dependency is updated, audited, listed in sideEffects)
      const event = await r.call('POST', '/events', { body: { name: 'Freeze', kind: 'freeze', start: '2027-12-20', finish: '2027-12-31', scope: 'all' } });
      expect(event.status, JSON.stringify(event.body)).toBe(201);
      const mirror = await depend(r, p.key, { type: 'event', title: 'Freeze window', eventId: event.body.data.id });
      expect(mirror.status, JSON.stringify(mirror.body)).toBe(201);
      const removed = await r.call('DELETE', `/events/${event.body.data.id}`, { ifMatch: event.body.data.version });
      expect(removed.status, JSON.stringify(removed.body)).toBe(200);
      expect(removed.body.meta.sideEffects).toEqual(expect.arrayContaining([expect.objectContaining({ entity: 'dependencies', id: mirror.body.data.id, field: 'eventId' })]));
      expect((await r.call('GET', `/dependencies/${mirror.body.data.id}`)).body.data).toMatchObject({ eventId: null, window: { start: '2027-12-20', finish: '2027-12-31' } });
      const audit = await r.db.collection('auditLog').find({ changeSetId: removed.body.changeSetId }).toArray();
      expect(audit.map((a) => `${a.entityType}:${a.action}`)).toEqual(expect.arrayContaining(['events:delete', 'dependencies:update']));

      // delete
      const gone = await r.call('DELETE', `/dependencies/${back.body.data.id}`, { ifMatch: back.body.data.version });
      expect(gone.status).toBe(200);
    } finally {
      await r.close();
    }
  });

  it('P04-AC-09 [api] externalRefs.apply is idempotent and keyed per document; lookup.externalRef is case-insensitive and never returns hidden records', async () => {
    const r = await refApp({ label: 'p4a9' });
    try {
      const p = await makeProject(r);
      const q = await makeProject(r);
      const task = await r.call('POST', `/projects/${p.key}/tasks`, { body: { name: 'Task' } });
      const milestone = await r.call('POST', `/projects/${p.key}/milestones`, { body: { name: 'Milestone' } });
      const apply = (body: Record<string, unknown>) => r.call('POST', '/external-refs', { body });

      const set = await apply({ entityType: 'tasks', id: task.body.data.id, action: 'set', system: 'JIRA', key: 'KEY-1001', url: 'https://jira.example.test/browse/KEY-1001' });
      expect(set.status, JSON.stringify(set.body)).toBe(200);
      expect(set.body.data).toMatchObject({ entityType: 'tasks', id: task.body.data.id, version: 2, label: 'Task', externalRefs: [{ system: 'jira', key: 'KEY-1001' }] });
      expect(set.body.changeSetId).toMatch(/^chs_/);
      // idempotent: the same set again changes nothing
      const again = await apply({ entityType: 'tasks', id: task.body.data.id, action: 'set', system: 'jira', key: 'key-1001', url: 'https://jira.example.test/browse/KEY-1001' });
      expect(again.body.changeSetId).toBeNull();
      expect(again.body.data.version).toBe(2);
      // a case variant of the key updates the entry instead of adding one; url and note are patched
      const noted = await apply({ entityType: 'tasks', id: task.body.data.id, action: 'set', system: 'jira', key: 'KEY-1001', note: 'primary' });
      expect(noted.body.data.externalRefs).toEqual([{ system: 'jira', key: 'KEY-1001', url: 'https://jira.example.test/browse/KEY-1001', note: 'primary' }]);
      const derived = await r.db.collection('tasks').findOne({ _id: task.body.data.id as never });
      expect(derived?.externalRefKeys).toEqual(['jira:key-1001']); // derived, never sent
      expect((await r.call('GET', `/tasks/${task.body.data.id}`)).body.data).not.toHaveProperty('externalRefKeys');

      // a whole-array replacement with a duplicate (system, lower(key)) is 422 duplicate_external_ref
      const duplicate = await r.call('PATCH', `/tasks/${task.body.data.id}`, { ifMatch: noted.body.data.version, body: { externalRefs: [{ system: 'jira', key: 'X-1', url: null, note: null }, { system: 'jira', key: 'x-1', url: null, note: null }] } });
      expect(duplicate.status).toBe(422);
      expect(codes(duplicate)).toContain('duplicate_external_ref');

      // the same pair on another record warns without naming it
      const elsewhere = await apply({ entityType: 'milestones', id: milestone.body.data.id, action: 'set', system: 'jira', key: 'KEY-1001' });
      expect(elsewhere.status).toBe(200);
      expect(elsewhere.body.warnings.map((w: { code: string }) => w.code)).toContain('external_ref_elsewhere');
      expect(JSON.stringify(elsewhere.body.warnings)).not.toContain(task.body.data.id);

      // a project reference is its epic (OWN-D44): system jira and a Jira key, upper-cased; a second key replaces the first; anything else is 422
      const notJira = await apply({ entityType: 'projects', id: q.id, action: 'set', system: 'github', key: 'org/repo#7' });
      expect(notJira.status, JSON.stringify(notJira.body)).toBe(422);
      const badKey = await apply({ entityType: 'projects', id: q.id, action: 'set', system: 'jira', key: 'not a key' });
      expect(badKey.status, JSON.stringify(badKey.body)).toBe(422);
      const onProject = await apply({ entityType: 'projects', id: q.id, action: 'set', system: 'jira', key: 'key-77' });
      expect(onProject.status, JSON.stringify(onProject.body)).toBe(200);
      expect(onProject.body.data).toMatchObject({ label: `Title ${q.key}`, externalRefs: [{ system: 'jira', key: 'KEY-77' }] });
      const replaced = await apply({ entityType: 'projects', id: q.id, action: 'set', system: 'jira', key: 'KEY-78' });
      expect(replaced.body.data.externalRefs).toEqual([{ system: 'jira', key: 'KEY-78', url: null, note: null }]);
      expect((await r.call('GET', `/projects/${q.key}`)).body.data.epic).toBe('KEY-78');
      const byEpic = await r.call('GET', '/lookup/external-ref', { query: { system: 'jira', key: 'key-78' } });
      expect(byEpic.body.data.map((row: { entityType: string; id: string }) => [row.entityType, row.id])).toEqual([['projects', q.id]]);
      const cleared = await apply({ entityType: 'projects', id: q.id, action: 'remove', system: 'jira', key: 'key-78' });
      expect(cleared.body.data.externalRefs).toEqual([]);
      expect((await r.call('GET', `/projects/${q.key}`)).body.data.epic).toBeNull();
      await apply({ entityType: 'projects', id: q.id, action: 'set', system: 'jira', key: 'KEY-79' }); // the epic the lookup legs below find

      // remove is idempotent
      const removed = await apply({ entityType: 'tasks', id: task.body.data.id, action: 'remove', system: 'JIRA', key: 'key-1001' });
      expect(removed.body.data.externalRefs).toEqual([]);
      expect(removed.body.changeSetId).toMatch(/^chs_/);
      const removedAgain = await apply({ entityType: 'tasks', id: task.body.data.id, action: 'remove', system: 'jira', key: 'key-1001' });
      expect(removedAgain.body.changeSetId).toBeNull();
      // expectedVersion is checked
      const stale = await apply({ entityType: 'tasks', id: task.body.data.id, action: 'set', system: 'jira', key: 'NEW-1', expectedVersion: 1 });
      expect(stale.status).toBe(409);
      expect((await apply({ entityType: 'tasks', id: 'tsk_00000000000000000000000000', action: 'set', system: 'jira', key: 'K' })).status).toBe(404);

      // lookup: case-insensitive on both parts, `ref` is the matching entry, `refs` all of them
      const found = await r.call('GET', '/lookup/external-ref', { query: { system: 'JIRA', key: 'key-1001' } });
      expect(found.status).toBe(200);
      expect(found.body.data).toHaveLength(1);
      expect(found.body.data[0]).toMatchObject({ entityType: 'milestones', id: milestone.body.data.id, projectId: p.id, projectKey: p.key, title: 'Milestone', status: 'upcoming', ref: { system: 'jira', key: 'KEY-1001' } });
      expect((await r.call('GET', '/lookup/external-ref', { query: { system: 'jira', key: 'nothing' } })).body.data).toEqual([]);
      expect((await r.call('GET', '/lookup/external-ref', { query: { system: 'jira', key: 'key-79' } })).body.data[0]).toMatchObject({ entityType: 'projects', id: q.id, ref: { system: 'jira', key: 'KEY-79' } });
      expect((await r.call('GET', '/lookup/external-ref', { query: { system: 'jira', key: 'key-79', types: 'task' } })).body.data).toEqual([]);
      expect((await r.call('GET', '/lookup/external-ref', {})).status).toBe(422); // system is required

      // never a deleted record: the project is deleted, its references stop matching unless includeDeleted
      const project = await r.call('GET', `/projects/${q.id}`);
      const gone = await r.call('DELETE', `/projects/${q.id}`, { ifMatch: project.body.data.version, query: { reason: 'Test delete.' } });
      expect(gone.status, JSON.stringify(gone.body)).toBe(200);
      expect((await r.call('GET', '/lookup/external-ref', { query: { system: 'jira', key: 'key-79' } })).body.data).toEqual([]);
      expect((await r.call('GET', '/lookup/external-ref', { query: { system: 'jira', key: 'key-79', includeDeleted: 'true' } })).body.data).toHaveLength(1);
      expect((await apply({ entityType: 'projects', id: q.id, action: 'remove', system: 'jira', key: 'KEY-79' })).status).toBe(404); // a deleted project is not found (API-070 item 14)
    } finally {
      await r.close();
    }
  });

  it('P04-AC-11 [api] projects.get expands milestones, tasks, assignments, dependencies and counts in the default sorts; taskStatus filters; a forbidden member is omitted', async () => {
    const r = await refApp({ label: 'p4a11' });
    try {
      const owner = await person(r);
      const p = await makeProject(r, { type: 'work', startDate: '2027-01-04' });
      const other = await makeProject(r);
      // milestones created out of date order: the default order is date then number, undated last
      const m = async (body: Record<string, unknown>) => (await r.call('POST', `/projects/${p.key}/milestones`, { body: { ...body } })).body.data;
      const late = await m({ name: 'Late', date: '2027-06-01' });
      const early = await m({ name: 'Early', date: '2027-02-01' });
      const undated = await m({ name: 'Undated' });
      const sameDay = await m({ name: 'Same day', date: '2027-02-01' });
      await r.call('POST', `/milestones/${late.id}/status`, { ifMatch: late.version, body: { status: 'done' } });
      const t1 = (await r.call('POST', `/projects/${p.key}/tasks`, { body: { name: 'T1' } })).body.data;
      const t2 = (await r.call('POST', `/projects/${p.key}/tasks`, { body: { name: 'T2' } })).body.data;
      const t3 = (await r.call('POST', `/projects/${p.key}/tasks`, { body: { name: 'T3' } })).body.data;
      await r.call('POST', `/tasks/${t2.id}/status`, { ifMatch: t2.version, body: { status: 'in-progress' } });
      await r.call('POST', `/tasks/${t3.id}/status`, { ifMatch: t3.version, body: { status: 'done' } });
      await assign(r, p.key, { personId: owner, allocationPercent: 50 });
      const open = (await depend(r, p.key, { type: 'project', title: 'Open one', target: { projectId: other.id } })).body.data;
      const done = (await depend(r, p.key, { type: 'decision', title: 'Done one' })).body.data;
      await r.call('POST', `/dependencies/${done.id}/resolve`, { ifMatch: done.version, body: {} });

      const got = await r.call('GET', `/projects/${p.key}`, { query: { expand: 'milestones,tasks,assignments,dependencies,counts,people' } });
      expect(got.status, JSON.stringify(got.body)).toBe(200);
      expect(got.body.data.milestones.map((x: { name: string }) => x.name)).toEqual(['Early', 'Same day', 'Late', 'Undated']);
      expect(got.body.data.tasks.map((x: { name: string }) => x.name)).toEqual(['T1', 'T2', 'T3']);
      expect(got.body.data.assignments).toHaveLength(1);
      expect(got.body.data.dependencies.map((x: { id: string }) => x.id)).toEqual([open.id, done.id]);
      expect(got.body.data.counts).toEqual({ milestones: { upcoming: 3, done: 1 }, tasks: { notStarted: 1, inProgress: 1, done: 1 }, assignments: 1, dependenciesOpen: 1, waits: 0 });
      expect(got.body.meta.people[owner]).toMatchObject({ kind: 'team' });
      expect(JSON.stringify(got.body.data)).not.toContain('externalRefKeys');
      void early; void undated; void sameDay; void t1;

      // taskStatus filters the expanded tasks only
      const filtered = await r.call('GET', `/projects/${p.key}`, { query: { expand: 'tasks,counts', taskStatus: 'in-progress,done' } });
      expect(filtered.body.data.tasks.map((x: { name: string }) => x.name)).toEqual(['T2', 'T3']);
      expect(filtered.body.data.counts.tasks.notStarted).toBe(1);
      expect((await r.call('GET', `/projects/${p.key}`, { query: { expand: 'tasks', taskStatus: 'bogus' } })).status).toBe(422);

      // the list expands the same way, and internal fields of embedded children go under presentation
      const listed = await r.call('GET', '/projects', { query: { expand: 'milestones,counts', limit: '50' } });
      const row = listed.body.data.find((x: { key: string }) => x.key === p.key);
      expect(row.milestones).toHaveLength(4);
      expect(row.counts.assignments).toBe(1);
      // OWN-D14 and OWN-D34: milestones, dependencies and assignments have no internal fields any more; a client that still sends assignment `notes` is refused
      const assignment = got.body.data.assignments[0] as { id: string; version: number };
      expect((await r.call('PATCH', `/assignments/${assignment.id}`, { ifMatch: assignment.version, body: { notes: 'INTERNAL-MARKER' } })).status).toBe(422);
      const internal = await r.call('GET', `/projects/${p.key}`, { query: { expand: 'milestones,assignments' } });
      expect(JSON.stringify(internal.body.data.assignments)).not.toContain('INTERNAL-MARKER');
      const presented = await r.call('GET', `/projects/${p.key}`, { query: { expand: 'milestones,assignments,dependencies', audience: 'presentation' } });
      expect(JSON.stringify(presented.body.data)).not.toContain('INTERNAL-MARKER');
      expect(internal.body.data.assignments[0]).not.toHaveProperty('notes');
      expect(presented.body.data.assignments[0]).not.toHaveProperty('notes');
      for (const key of ['action', 'notes']) expect(internal.body.data.milestones[0], key).not.toHaveProperty(key);
      for (const key of ['asWritten', 'notes']) expect(presented.body.data.dependencies[0], key).not.toHaveProperty(key);
    } finally {
      await r.close();
    }
  });
});
