import { afterAll, describe, expect, it } from 'vitest';
import { validateMilestone, MILESTONE_ERROR_CODES, TASK_ERROR_CODES } from '@pp/engine/internal';
import { dropTestDbs } from '../support/testdb.ts';
import { statusReasonLeg } from '../p12/mcp-legs.ts';
import { etagOf, refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';

afterAll(dropTestDbs);

const person = async (r: Ref): Promise<string> => {
  const response = await r.call('POST', '/people', { body: { name: 'P owner', kind: 'team', capacity: [{ from: '2027-01-04', percent: 50 }] } });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return response.body.data.id;
};
const addMilestone = (r: Ref, key: string, body: Record<string, unknown>, token = false) => r.call('POST', `/projects/${key}/milestones`, { body, token });
const addTask = (r: Ref, key: string, body: Record<string, unknown>) => r.call('POST', `/projects/${key}/tasks`, { body });
const codes = (response: { body: { errors?: { code: string }[] } }): string[] => (response.body.errors ?? []).map((e) => e.code);

describe('milestones and tasks (P4a)', () => {
  it('P04-AC-01 [api] milestone numbers come from the counter of the project in the transaction, parallel creates are unique, and the numbers stay 1 to N when one is deleted (OWN-D85)', async () => {
    const r = await refApp({ label: 'p4n' });
    try {
      const p = await makeProject(r);
      const first = await addMilestone(r, p.key, { name: 'One' });
      const second = await addMilestone(r, p.key, { name: 'Two' });
      expect([first.status, second.status]).toEqual([201, 201]);
      expect([first.body.data.number, second.body.data.number]).toEqual([1, 2]);
      const project = await r.call('GET', `/projects/${p.key}`);
      expect(project.body.data.nextMilestoneNumber).toBe(3);

      const parallel = await Promise.all(Array.from({ length: 4 }, (_, i) => addMilestone(r, p.key, { name: `Par ${i}` })));
      expect(parallel.map((x) => x.status)).toEqual([201, 201, 201, 201]);
      expect(parallel.map((x) => x.body.data.number).sort()).toEqual([3, 4, 5, 6]);

      const sent = await addMilestone(r, p.key, { name: 'Sent', number: 9 });
      expect(sent.status).toBe(422);
      expect(codes(sent)).toEqual(['too_big']); // OWN-D85: 1 to 7
      expect((await r.call('GET', `/projects/${p.key}`)).body.data.nextMilestoneNumber).toBe(7);

      // delete number 2: the ones after it move up, and the next milestone is 6
      const del = await r.call('DELETE', `/milestones/${second.body.data.id}`, { ifMatch: second.body.data.version });
      expect(del.status).toBe(200);
      const after = await addMilestone(r, p.key, { name: 'After' });
      expect(((await r.db.collection('milestones').findOne({ _id: after.body.data.id })) as unknown as { number: number }).number).toBe(6);
      expect(after.body.data.number).toBe(6);
      expect((await r.call('GET', `/projects/${p.key}`)).body.data.nextMilestoneNumber).toBe(7);
    } finally {
      await r.close();
    }
  });

  it('P04-AC-02 [api] every milestone and deadline code, including the kind change to event naming the undated milestone', async () => {
    const r = await refApp({ label: 'p4m' });
    try {
      const owner = await person(r);
      const p = await makeProject(r);
      const bad = async (body: Record<string, unknown>, code: string) => {
        const response = await addMilestone(r, p.key, body);
        expect(response.status, `${code}: ${JSON.stringify(response.body)}`).toBe(422);
        expect(codes(response), code).toContain(code);
      };
      await bad({ name: '   ' }, 'milestone.name_required');
      // OWN-D37: a milestone has no owner, no date confirmation, no actual date and no resourcing flag: each member is an unknown key (422), and a milestone without an owner is valid
      for (const [key, value] of [['ownerId', owner], ['dateConfirmed', false], ['actualDate', '2026-12-01'], ['needsMoreResourcing', true]] as const) await bad({ name: `With ${key}`, [key]: value }, 'unrecognized_keys');
      await bad({ kind: 'deadline', name: 'No date' }, 'milestone.date_required');
      await bad({ name: 'Bad day', date: '2027-02-30' }, 'milestone.date_invalid');
      await bad({ kind: 'deadline', name: 'Numbered', date: '2027-03-01', number: 4 }, 'milestone.key_date_number_forbidden');
      // OWN-D16: the kind key-date is removed: an ordinary validation error, nothing is written
      const removedKind = await addMilestone(r, p.key, { kind: 'key-date', name: 'Gone', date: '2027-03-01' });
      expect(removedKind.status, JSON.stringify(removedKind.body)).toBe(422);
      expect(JSON.stringify(removedKind.body)).toContain('/kind');
      await bad({ name: 'Wrong type', deadlineType: 'hard' }, 'milestone.deadline_type_on_non_deadline');

      // warnings
      const deadline = await addMilestone(r, p.key, { kind: 'deadline', name: 'Support ends', date: '2027-03-31' });
      expect(deadline.status).toBe(201);
      expect(deadline.body.data.number).toBeNull();
      expect(deadline.body.warnings.map((w: { code: string }) => w.code)).toContain('milestone.deadline_type_missing');
      // a task naming a deadline: milestone.key_date_not_referenceable (the code keeps its name, OWN-D16; the message names a deadline)
      const task = await addTask(r, p.key, { name: 'On deadline', milestoneId: deadline.body.data.id });
      expect(task.status).toBe(422);
      expect(codes(task)).toContain('milestone.key_date_not_referenceable');
      expect(JSON.stringify(task.body)).toContain('A deadline cannot be referenced.');

      // kind change leg (ruling Q8): an undated milestone 3 blocks the move to event
      const m1 = await addMilestone(r, p.key, { name: 'Dated', date: '2027-02-19' });
      const m2 = await addMilestone(r, p.key, { name: 'Undated' });
      expect(m2.status).toBe(201);
      expect(m2.body.data.number).toBe(2);
      expect(m1.body.data.number).toBe(1);
      const current = await r.call('GET', `/projects/${p.key}`);
      const blocked = await r.call('PATCH', `/projects/${p.key}`, { ifMatch: etagOf(current.headers), body: { type: 'event' } });
      expect(blocked.status).toBe(422);
      const issue = blocked.body.errors.find((e: { code: string }) => e.code === 'milestone.date_required');
      expect(issue, JSON.stringify(blocked.body)).toBeTruthy();
      expect(JSON.stringify(issue)).toContain(m2.body.data.id);
      expect(issue.params).toMatchObject({ number: 2, name: 'Undated' });

      // the update-side codes
      const upd = await r.call('PATCH', `/milestones/${m1.body.data.id}`, { ifMatch: m1.body.data.version, body: { number: 5 } });
      expect(upd.status).toBe(422);
      expect(codes(upd)).toEqual(['too_big']); // OWN-D85: 1 to 2

      // codes the service assigns itself are proven on the pure rule
      const base = { id: 'mil_x', kind: 'milestone', number: 1 as number | null, name: 'n', date: null, deadlineType: null, status: 'upcoming' };
      const extras = { today: '2026-12-06', projectKind: 'work', siblingNumbers: new Set<number>() };
      const has = (m: Partial<Omit<typeof base, 'number'>> & { number?: number | null }, e: Partial<typeof extras> & { before?: { nextMilestoneNumber: number } } = {}) => validateMilestone({ ...base, ...m }, { ...extras, ...e }).map((i) => i.code);
      expect(has({ number: null })).toContain('milestone.number_required');
      expect(has({}, { siblingNumbers: new Set([1]) })).toContain('milestone.number_duplicate');
      expect(has({ number: 2 }, { before: { nextMilestoneNumber: 3 } })).toEqual([]); // OWN-D85: a number may change
      expect(has({ number: 3 }, { before: { nextMilestoneNumber: 3 } })).toContain('milestone.number_immutable');
      expect(has({ kind: 'deadline', number: 3 })).toContain('milestone.key_date_number_forbidden');
      expect(validateMilestone({ ...base, kind: 'deadline', number: 3 }, extras).find((i) => i.code === 'milestone.key_date_number_forbidden')?.message).toBe('A deadline has no number.');
      expect(MILESTONE_ERROR_CODES.length).toBe(10); // OWN-D37: owner_required and the two actual_date_* codes are gone
    } finally {
      await r.close();
    }
  });

  it('P04-AC-03 [api] every task code; unknown keys ownerIds, ownerText, start, finish, datesPinned are rejected', async () => {
    const r = await refApp({ label: 'p4t' });
    try {
      const p = await makeProject(r);
      const other = await makeProject(r);
      const ms = await addMilestone(r, other.key, { name: 'Elsewhere' });
      const bad = async (body: Record<string, unknown>, code: string) => {
        const response = await addTask(r, p.key, body);
        expect(response.status, `${code}: ${JSON.stringify(response.body)}`).toBe(422);
        expect(codes(response), code).toContain(code);
      };
      await bad({ name: ' ' }, 'task.name_required');
      await bad({ name: 'T', effortDays: -1 }, 'task.effort_invalid');
      await bad({ name: 'T', effortDays: 1001 }, 'task.effort_invalid');
      await bad({ name: 'T', effortDays: 1.2345 }, 'value.precision_exceeded'); // BR-GEN-4: more than 3 decimals is a precision error, never rounded
      await bad({ name: 'T', milestoneId: 'mil_00000000000000000000000000' }, 'task.milestone_missing');
      await bad({ name: 'T', milestoneId: ms.body.data.id }, 'task.milestone_wrong_project');
      await bad({ name: 'T', actualFinish: '2026-01-01' }, 'task.actual_finish_requires_done');
      await bad({ name: 'T', status: 'done', actualFinish: '2099-01-01' }, 'task.actual_finish_future');
      for (const key of ['ownerIds', 'ownerText', 'start', 'finish', 'datesPinned']) {
        const response = await addTask(r, p.key, { name: 'T', [key]: key === 'datesPinned' ? true : 'x' });
        expect(response.status, key).toBe(422);
        expect(JSON.stringify(response.body), key).toContain(key);
      }

      // warnings: unsized and duplicate name
      const one = await addTask(r, p.key, { name: 'Dup' });
      expect(one.status).toBe(201);
      expect(one.body.warnings.map((w: { code: string }) => w.code)).toContain('task.unsized');
      const two = await addTask(r, p.key, { name: ' dup ', effortDays: 2 });
      expect(two.body.warnings.map((w: { code: string }) => w.code)).toContain('task.name_duplicate');

      // an event project has no tasks
      const ev = await makeProject(r, { type: 'event', startDate: '2027-05-01', finishDate: '2027-05-02' });
      const onEvent = await addTask(r, ev.key, { name: 'Nope' });
      expect(onEvent.status).toBe(422);
      expect(codes(onEvent)).toContain('task.on_event_project');
      expect(TASK_ERROR_CODES.length).toBe(7);
    } finally {
      await r.close();
    }
  });

  it('P04-AC-07 [api] a project, milestone and task chain with tempIds in one changes.apply gives an idMap; a forward reference is rejected at its operation path', async () => {
    const r = await refApp({ label: 'p4c' });
    try {
      const owner = await person(r);
      const ok = await r.call('POST', '/changes', {
        body: {
          reason: 'Chain create.',
          operations: [
            { op: 'create', entity: 'projects', tempId: 'p', data: { key: 'chain-one', title: 'Chain One' } },
            { op: 'create', entity: 'milestones', tempId: 'm', data: { projectId: '@p', name: 'M' } },
            { op: 'create', entity: 'tasks', tempId: 't', data: { projectId: '@p', name: 'T', milestoneId: '@m', effortDays: 2 } },
            { op: 'create', entity: 'projects', tempId: 'q', data: { key: 'chain-two', title: 'Chain Two' } },
            { op: 'create', entity: 'assignments', tempId: 'a', data: { projectId: '@p', personId: owner, allocationPercent: 50 } },
            { op: 'create', entity: 'dependencies', tempId: 'd', data: { projectId: '@p', milestoneId: '@m', type: 'project', title: 'Needs chain two', target: { projectId: '@q' } } },
          ],
        },
        key: 'chain-1',
      });
      expect(ok.status, JSON.stringify(ok.body)).toBe(201);
      const idMap = ok.body.data.idMap;
      expect(Object.keys(idMap).sort()).toEqual(['a', 'd', 'm', 'p', 'q', 't']);
      // the assignment and dependency legs (P4a-SI-1): the tempIds resolved to the ids created in the same change set
      expect((await r.call('GET', `/assignments/${idMap.a}`)).body.data).toMatchObject({ projectId: idMap.p, personId: owner, allocationPercent: 50 });
      expect((await r.call('GET', `/dependencies/${idMap.d}`)).body.data).toMatchObject({ projectId: idMap.p, milestoneId: idMap.m, target: { projectId: idMap.q, milestoneId: null } });
      const task = await r.call('GET', `/tasks/${idMap.t}`);
      expect(task.body.data).toMatchObject({ projectId: idMap.p, milestoneId: idMap.m });
      expect((await r.call('GET', `/milestones/${idMap.m}`)).body.data.number).toBe(1);

      const forward = await r.call('POST', '/changes', {
        body: {
          reason: 'Forward.',
          operations: [
            { op: 'create', entity: 'tasks', tempId: 't2', data: { projectId: idMap.p, name: 'T2', milestoneId: '@m2' } },
            { op: 'create', entity: 'milestones', tempId: 'm2', data: { projectId: idMap.p, name: 'M2' } },
          ],
        },
        key: 'chain-2',
      });
      expect(forward.status).toBe(422);
      expect(JSON.stringify(forward.body.errors)).toContain('/operations/0/data/milestoneId');
      const undeclared = await r.call('POST', '/changes', {
        body: { reason: 'Undeclared.', operations: [{ op: 'create', entity: 'tasks', data: { projectId: idMap.p, name: 'T3', milestoneId: '@nope' } }] },
        key: 'chain-3',
      });
      expect(undeclared.status).toBe(422);
      expect(JSON.stringify(undeclared.body.errors)).toContain('/operations/0/data/milestoneId');
    } finally {
      await r.close();
    }
  });

  it('P04-AC-10 [api] deleting a referenced milestone is 422 milestone.delete_referenced with counts; detach=true nulls the references with cascades in sideEffects and audit', async () => {
    const r = await refApp({ label: 'p4d' });
    try {
      const p = await makeProject(r);
      const m = await addMilestone(r, p.key, { name: 'Referenced' });
      const t1 = await addTask(r, p.key, { name: 'A', milestoneId: m.body.data.id });
      const t2 = await addTask(r, p.key, { name: 'B', milestoneId: m.body.data.id });
      expect([t1.status, t2.status]).toEqual([201, 201]);
      // a dependency pointing at the milestone (a project dependency whose target is a milestone of another project), created through the API (P4a-SI-2)
      const other = await makeProject(r);
      const otherMilestone = await addMilestone(r, other.key, { name: 'Target' });
      const dependency = await r.call('POST', `/projects/${p.key}/dependencies`, { body: { type: 'project', title: 'Needs the target', target: { projectId: other.id, milestoneId: otherMilestone.body.data.id }, milestoneId: m.body.data.id }, key: 'p4d-dep' });
      expect(dependency.status, JSON.stringify(dependency.body)).toBe(201);

      const refused = await r.call('DELETE', `/milestones/${m.body.data.id}`, { ifMatch: m.body.data.version });
      expect(refused.status).toBe(422);
      expect(refused.body.code).toBe('validation');
      expect(refused.body.errors[0].code).toBe('milestone.delete_referenced');
      expect(refused.body.errors[0].params).toEqual({ taskCount: 2, dependencyCount: 1 });
      expect((await r.call('GET', `/milestones/${m.body.data.id}`)).status).toBe(200);

      const detached = await r.call('DELETE', `/milestones/${m.body.data.id}`, { ifMatch: m.body.data.version, query: { detach: 'true' } });
      expect(detached.status, JSON.stringify(detached.body)).toBe(200);
      const effects = detached.body.meta.sideEffects;
      expect(effects.length).toBe(3); // the two tasks and the dependency (P4a-SI-2)
      expect(effects.filter((effect: { entity: string }) => effect.entity === 'dependencies')).toEqual([expect.objectContaining({ id: dependency.body.data.id, field: 'milestoneId', before: m.body.data.id, after: null })]);
      expect(JSON.stringify(effects)).toContain('milestoneId');
      expect((await r.call('GET', `/dependencies/${dependency.body.data.id}`)).body.data.milestoneId).toBeNull();
      expect((await r.call('GET', `/tasks/${t1.body.data.id}`)).body.data.milestoneId).toBeNull();
      expect((await r.call('GET', `/tasks/${t2.body.data.id}`)).body.data.milestoneId).toBeNull();
      const audit = await r.db.collection('auditLog').find({ changeSetId: detached.body.changeSetId }).toArray();
      expect(audit.map((a) => `${a.entityType}:${a.action}`).sort()).toEqual(expect.arrayContaining(['milestones:delete', 'tasks:update', 'tasks:update', 'dependencies:update']));

      // the target milestone of a dependency is a reference too: refused with the count, detached as `/target/milestoneId`
      const targetRefused = await r.call('DELETE', `/milestones/${otherMilestone.body.data.id}`, { ifMatch: otherMilestone.body.data.version });
      expect(targetRefused.status).toBe(422);
      expect(targetRefused.body.errors[0].params).toEqual({ taskCount: 0, dependencyCount: 1 });
      const targetDetached = await r.call('DELETE', `/milestones/${otherMilestone.body.data.id}`, { ifMatch: otherMilestone.body.data.version, query: { detach: 'true' } });
      expect(targetDetached.status, JSON.stringify(targetDetached.body)).toBe(200);
      expect(targetDetached.body.meta.sideEffects).toEqual([expect.objectContaining({ entity: 'dependencies', id: dependency.body.data.id, field: 'target.milestoneId' })]);
      expect((await r.call('GET', `/dependencies/${dependency.body.data.id}`)).body.data.target).toEqual({ projectId: other.id, milestoneId: null });
    } finally {
      await r.close();
    }
  });

  it('P04-AC-25 [api] kind is immutable (422 immutable_field) and a deleted number is never reissued', async () => {
    const r = await refApp({ label: 'p4k' });
    try {
      const p = await makeProject(r);
      const m = await addMilestone(r, p.key, { name: 'Kind' });
      const change = await r.call('PATCH', `/milestones/${m.body.data.id}`, { ifMatch: m.body.data.version, body: { kind: 'deadline', date: '2027-01-01' } });
      expect(change.status).toBe(422);
      expect(codes(change)).toContain('immutable_field');
      // the same kind is accepted
      const same = await r.call('PATCH', `/milestones/${m.body.data.id}`, { ifMatch: m.body.data.version, body: { kind: 'milestone', name: 'Kind 2' } });
      expect(same.status, JSON.stringify(same.body)).toBe(200);

      const del = await r.call('DELETE', `/milestones/${m.body.data.id}`, { ifMatch: etagOf(same.headers) });
      expect(del.status).toBe(200);
      const next = await addMilestone(r, p.key, { name: 'Next' });
      expect(((await r.db.collection('milestones').findOne({ _id: next.body.data.id })) as unknown as { number: number }).number).toBe(1); // OWN-D85: 1 to N
      expect(next.body.data.number).toBe(1);
    } finally {
      await r.close();
    }
  });

  it('REL-AC-19 [api] a token sets status without a reason and the change set carries the generated reason; a token tasks.update of effortDays without a reason is 422 reason_required and writes nothing', async () => {
    await statusReasonLeg(); // the MCP leg carried by P12c (Part 12 section 5)
    const r = await refApp({ label: 'p4s' });
    try {
      const p = await makeProject(r);
      const m = await addMilestone(r, p.key, { name: 'Gate' });
      const t = await addTask(r, p.key, { name: 'Build', effortDays: 2 });

      const task = await r.call('POST', `/tasks/${t.body.data.id}/status`, { token: true, ifMatch: t.body.data.version, body: { status: 'done' } });
      expect(task.status, JSON.stringify(task.body)).toBe(200);
      const taskSet = await r.db.collection('changeSets').findOne({ _id: task.body.changeSetId as never });
      expect((taskSet as unknown as { reason: string }).reason).toBe('Task Build marked done');

      const ms = await r.call('POST', `/milestones/${m.body.data.id}/status`, { token: true, ifMatch: m.body.data.version, body: { status: 'done' } });
      expect(ms.status, JSON.stringify(ms.body)).toBe(200);
      const msSet = await r.db.collection('changeSets').findOne({ _id: ms.body.changeSetId as never });
      expect((msSet as unknown as { reason: string }).reason).toBe('Milestone Gate marked done');

      const before = (await r.call('GET', `/tasks/${t.body.data.id}`)).headers;
      const noReason = await r.call('PATCH', `/tasks/${t.body.data.id}`, { token: true, ifMatch: etagOf(task.headers), body: { effortDays: 5 } });
      expect(noReason.status).toBe(422);
      expect(noReason.body.code === 'reason_required' || codes(noReason).includes('reason_required'), JSON.stringify(noReason.body)).toBe(true);
      const afterRead = await r.call('GET', `/tasks/${t.body.data.id}`);
      expect(afterRead.body.data.effortDays).toBe(2);
      expect(etagOf(afterRead.headers)).toBe(etagOf(before));
    } finally {
      await r.close();
    }
  });
});
