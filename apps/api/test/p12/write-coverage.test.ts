// P12-AC-25 (MCP-018, MCP-019, MCP-621, MCP-622, MCP-623, MCP-626, rulings Z3, Z6, Z13): the write-coverage table of Part 6 section 3.6,
// one test row per entity and verb with no empty cell, run against the synthetic fixture `plan` through the in-process SDK client.
// The table is this test's own encoding of the specification (GR-11); the adapter has no such table.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { startHarness } from './harness.ts';
import type { Harness } from './harness.ts';

/** `tool:<name>` is a registered tool, `AC` is `apply_changes`, `n/a` is not applicable. Every cell is filled (MCP-621). */
const COVERAGE: Record<string, { create: string[]; update: string[]; delete: string[] }> = {
  projects: { create: ['tool:create_project', 'AC'], update: ['tool:update_project', 'AC'], delete: ['tool:delete_project', 'tool:restore_project'] },
  milestones: { create: ['tool:create_milestone', 'AC'], update: ['tool:update_milestone', 'tool:update_milestone_status', 'AC'], delete: ['AC'] },
  tasks: { create: ['tool:create_task', 'AC'], update: ['tool:update_task', 'tool:update_task_status', 'AC'], delete: ['AC'] },
  assignments: { create: ['tool:set_assignment', 'AC'], update: ['tool:set_assignment', 'AC'], delete: ['AC'] },
  dependencies: { create: ['tool:create_dependency', 'AC'], update: ['tool:update_dependency', 'AC'], delete: ['AC'] },
  people: { create: ['AC'], update: ['AC'], delete: ['tool:delete_person', 'tool:restore_person'] },
  availability: { create: ['tool:set_capacity', 'AC'], update: ['tool:set_capacity', 'AC'], delete: ['AC'] },
  goals: { create: ['AC'], update: ['AC'], delete: ['AC'] },
  groups: { create: ['AC'], update: ['AC'], delete: ['AC'] },
  events: { create: ['AC'], update: ['AC'], delete: ['AC'] },
  settings: { create: ['n/a'], update: ['tool:update_settings'], delete: ['n/a'] },
  attachments: { create: ['AC'], update: ['AC'], delete: ['AC'] },
};
/** The `OperationEntity` of Part 3 DM-800 as the table's rows name them (availability is the `capacity` of `people`). */
const OPERATION_ENTITIES = ['projects', 'milestones', 'tasks', 'assignments', 'dependencies', 'events', 'people', 'goals', 'groups', 'attachments', 'settings'];

let h: Harness;
beforeAll(async () => {
  h = await startHarness('p12cov');
});
afterAll(async () => {
  await h.close();
  await dropTestDbs();
});

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- tool results are asserted structurally
describe('write coverage', () => {
  it('P12-AC-25 [mcp] every entity of the write-coverage table is created, updated and deleted through its tool or apply_changes (one row per entity and verb), the opened routes are class D with a mandatory reason, undone by undo_change, and settings need a dry run and its previewHash', async () => {
    const client = await h.connect();
    const tools = (await client.listTools()).tools;
    const registered = new Set(tools.map((tool) => tool.name));

    // MCP-621: no cell is empty, every tool named is registered, every OperationEntity has a row
    for (const [entity, row] of Object.entries(COVERAGE)) {
      for (const verb of ['create', 'update', 'delete'] as const) {
        expect(row[verb].length, `${entity} ${verb}`).toBeGreaterThan(0);
        for (const cell of row[verb]) if (cell.startsWith('tool:')) expect(registered.has(cell.slice(5)), `${entity} ${verb} ${cell}`).toBe(true);
      }
    }
    for (const entity of OPERATION_ENTITIES) expect(Object.keys(COVERAGE), entity).toContain(entity);

    const call = async (name: string, args: Record<string, unknown>): Promise<{ err: boolean; body: Body }> => {
      const result = await client.callTool({ name, arguments: args });
      return { err: result.isError === true, body: result.structuredContent as Body };
    };
    const ok = async (name: string, args: Record<string, unknown>): Promise<Body> => {
      const result = await call(name, args);
      expect(result.err, `${name} ${JSON.stringify(args).slice(0, 160)} -> ${JSON.stringify(result.body).slice(0, 400)}`).toBe(false);
      return result.body;
    };
    const cursor = ((await ok('plan_summary', {})).data as Body).feedCursor as string;
    /** The change set appears in `get_changes` (the hub's feed, own writes included). */
    const inFeed = async (changeSetId: string): Promise<boolean> => {
      let after: string | null = cursor;
      for (let page = 0; page < 20 && after !== null; page += 1) {
        const feed = await ok('get_changes', { after, includeOwn: true, limit: 200 });
        if ((feed.data as Body[]).some((event) => event.changeSetId === changeSetId)) return true;
        after = feed.page?.hasMore ? (feed.page.nextCursor as string) : null;
      }
      return false;
    };
    const reason = 'Owner asked for this on 2026-12-05';
    const written = async (name: string, args: Record<string, unknown>): Promise<Body> => {
      const body = await ok(name, { reason, ...args });
      expect(body.tool.applied, name).toBe(true);
      if (body.changeSetId) expect(await inFeed(body.changeSetId), `${name} in get_changes`).toBe(true);
      return body;
    };

    // ---- projects -------------------------------------------------------------------------------------------------------------
    const one = (await written('create_project', { key: 'cov-one', title: 'Coverage One', lifecycle: 'proposed', startDate: '2027-03-01', sizeDays: 15 })).data as Body;
    expect(one.id).toMatch(/^prj_/);
    const two = await written('apply_changes', { operations: [
      { op: 'create', entity: 'projects', tempId: 'two', data: { key: 'cov-two', title: 'Coverage Two', lifecycle: 'proposed', startDate: '2027-03-08' } },
      { op: 'create', entity: 'milestones', tempId: 'gate', data: { projectId: '@two', name: 'Gate one', date: '2027-03-10' } },
      { op: 'create', entity: 'tasks', tempId: 'work', data: { projectId: '@two', name: 'Work one', effortDays: 2, milestoneId: '@gate' } },
    ] });
    const ids = two.data.idMap as Record<string, string>;
    expect(Object.keys(ids).sort()).toEqual(['gate', 'two', 'work']);
    const oneUpdated = (await written('update_project', { projectRef: 'cov-one', expectedVersion: one.version, summary: 'One summary' })).data as Body;
    expect(oneUpdated.version).toBe(one.version + 1);
    const twoProject = ((await ok('get_project', { projectRef: 'cov-two' })).data as Body);
    await written('apply_changes', { operations: [{ op: 'update', entity: 'projects', id: 'cov-two', expectedVersion: twoProject.version, data: { summary: 'Two summary' } }] });

    // ---- milestones, tasks (create_milestone, create_task, status writers, apply_changes, a delete with detach) --------------
    const gate2 = (await written('create_milestone', { projectRef: 'cov-one', name: 'Gate two', date: '2027-03-17' })).data as Body;
    expect(gate2.number).toBe(1);
    const task1 = (await written('create_task', { projectRef: 'cov-one', name: 'Task one', effortDays: 3, milestoneId: `cov-one#${gate2.number}` })).data as Body;
    const taskUpdated = (await written('update_task', { taskId: task1.id, expectedVersion: task1.version, effortDays: 4 })).data as Body;
    const taskDone = (await written('update_task_status', { taskId: { projectId: 'cov-one', name: 'Task one' }, expectedVersion: taskUpdated.version, status: 'in-progress' })).data as Body;
    expect(taskDone.status).toBe('in-progress');
    await written('update_milestone', { milestoneId: gate2.id, expectedVersion: gate2.version, doneWhen: 'The gate review is signed' });
    const gateNow = ((await ok('list_milestones', { projectId: 'cov-one' })).data as Body[]).find((m) => m.id === gate2.id) as Body;
    const gateStatus = (await written('update_milestone_status', { milestoneId: 'cov-one#1', expectedVersion: gateNow.version, status: 'done' })).data as Body;
    expect(gateStatus.status).toBe('done');
    await written('apply_changes', { operations: [{ op: 'update', entity: 'milestones', id: gate2.id, expectedVersion: gateStatus.version, data: { doneWhen: 'AC note' } }, { op: 'create', entity: 'tasks', data: { projectId: 'cov-one', name: 'Task AC', effortDays: 1 } }] });
    // a delete is refused without allowDeletes, then with `detach` the referencing task is released (milestone.delete_referenced otherwise)
    const taskAfter = ((await ok('list_tasks', { projectId: 'cov-one' })).data as Body[]);
    const gateFinal = ((await ok('list_milestones', { projectId: 'cov-one' })).data as Body[]).find((m) => m.id === gate2.id) as Body;
    const del = [{ op: 'delete', entity: 'milestones', id: gate2.id, expectedVersion: gateFinal.version }];
    const noAllow = await call('apply_changes', { reason, operations: del });
    expect(noAllow.body).toMatchObject({ code: 'field_not_permitted', errors: [{ path: '/operations/0/op' }] });
    const referenced = await call('apply_changes', { reason, allowDeletes: true, operations: del });
    expect(referenced.body.errors[0].code).toBe('milestone.delete_referenced');
    const detached = await written('apply_changes', { allowDeletes: true, operations: [{ ...del[0], detach: true }] });
    expect(JSON.stringify(detached.data.sideEffects)).toContain('milestoneId');
    expect(taskAfter.length).toBeGreaterThanOrEqual(2);

    // ---- tasks delete, assignments, dependencies ----------------------------------------------------------------------------
    const taskNow = ((await ok('list_tasks', { projectId: 'cov-one' })).data as Body[]).find((t) => t.name === 'Task AC') as Body;
    await written('apply_changes', { allowDeletes: true, operations: [{ op: 'delete', entity: 'tasks', id: taskNow.id, expectedVersion: taskNow.version }] });
    const assignment = (await written('set_assignment', { projectRef: 'cov-one', personId: 'Avery', allocationPercent: 25, role: 'Lead' })).data as Body;
    const reallocated = (await written('set_assignment', { projectRef: 'cov-one', personId: 'Avery', allocationPercent: 30 })).data as Body;
    expect(reallocated.id).toBe(assignment.id);
    expect(reallocated.allocationPercent).toBe(30);
    const viaAc = await written('apply_changes', { operations: [{ op: 'create', entity: 'assignments', data: { projectId: 'cov-one', personId: 'Blake', allocationPercent: 10 } }] });
    const blakeAssignment = viaAc.data.results[0] as Body;
    await written('apply_changes', { operations: [{ op: 'update', entity: 'assignments', id: blakeAssignment.id, expectedVersion: blakeAssignment.versionAfter, data: { allocationPercent: 15 } }] });
    const blakeNow = (await h.db.collection('assignments').findOne({ _id: blakeAssignment.id as never })) as unknown as Body;
    await written('apply_changes', { allowDeletes: true, operations: [{ op: 'delete', entity: 'assignments', id: blakeAssignment.id, expectedVersion: blakeNow.version }] });
    const dependency = (await written('create_dependency', { projectRef: 'cov-one', type: 'decision', title: 'Pick the vendor', ownerId: 'Avery', needBy: '2027-03-12' })).data as Body;
    const dependencyUpdated = (await written('update_dependency', { dependencyId: dependency.id, expectedVersion: dependency.version, status: 'resolved', resolvedOn: '2026-12-04' })).data as Body;
    const viaDep = await written('apply_changes', { operations: [{ op: 'create', entity: 'dependencies', data: { projectId: 'cov-one', type: 'vendor', title: 'Vendor key' } }] });
    const depRow = viaDep.data.results[0] as Body;
    await written('apply_changes', { operations: [{ op: 'update', entity: 'dependencies', id: depRow.id, expectedVersion: depRow.versionAfter, data: { whenNote: 'AC note' } }] });
    await written('apply_changes', { allowDeletes: true, operations: [{ op: 'delete', entity: 'dependencies', id: depRow.id, expectedVersion: depRow.versionAfter + 1 }, { op: 'delete', entity: 'dependencies', id: dependency.id, expectedVersion: dependencyUpdated.version }] });

    // ---- people and availability --------------------------------------------------------------------------------------------
    const hire = await written('apply_changes', { operations: [{ op: 'create', entity: 'people', data: { name: 'Temp Person', kind: 'team' } }] });
    const hireRow = hire.data.results[0] as Body;
    await written('apply_changes', { operations: [{ op: 'update', entity: 'people', id: 'Temp Person', expectedVersion: hireRow.versionAfter, data: { title: 'Contractor' } }] });
    const cap1 = (await written('set_capacity', { personId: 'Temp Person', from: 'start', percent: 80 })).data as Body;
    const cap2 = (await written('set_capacity', { personId: 'Temp Person', from: '2027-02-01', percent: 60, note: 'Part time' })).data as Body;
    expect(cap2.capacity).toHaveLength(2);
    const cap3 = (await written('set_capacity', { personId: 'Temp Person', from: '2027-02-01', percent: 50 })).data as Body;
    expect(cap3.capacity.filter((row: Body) => row.from === '2027-02-01')).toEqual([expect.objectContaining({ percent: 50 })]);
    const viaCap = await written('apply_changes', { operations: [{ op: 'update', entity: 'people', id: 'Temp Person', expectedVersion: cap3.version, data: { capacity: [{ from: null, percent: 90, note: null }] } }] });
    expect(viaCap.data.results[0].versionAfter).toBe(cap3.version + 1);
    expect(cap1.capacity).toHaveLength(1);
    const personNow = ((await ok('get_person', { personId: 'Temp Person' })).data as Body).person as Body;
    expect(personNow.capacity).toEqual([{ percent: 90 }]); // the read form omits the null start and note

    // ---- goals, groups, events, attachments -------------------------------------------------------------------------------------
    const created = await written('apply_changes', { operations: [
      { op: 'create', entity: 'goals', tempId: 'g', data: { name: 'Coverage goal', color: '#0f766e' } },
      { op: 'create', entity: 'groups', tempId: 'grp', data: { name: 'Coverage group' } },
      { op: 'create', entity: 'events', data: { name: 'Coverage freeze', kind: 'freeze', start: '2027-06-01', finish: '2027-06-03', scope: 'all' } },
      { op: 'create', entity: 'attachments', data: { projectId: 'cov-one', title: 'Charter', url: 'https://example.test/charter', kind: 'link' } },
    ] });
    const rows = created.data.results as Body[];
    const [goal, group, event, attachment] = rows as [Body, Body, Body, Body];
    await written('apply_changes', { operations: [
      { op: 'update', entity: 'goals', id: goal.id, expectedVersion: goal.versionAfter, data: { outcome: 'Fewer incidents' } },
      { op: 'update', entity: 'groups', id: group.id, expectedVersion: group.versionAfter, data: { description: 'Shared' } },
      { op: 'update', entity: 'events', id: event.id, expectedVersion: event.versionAfter, data: { finish: '2027-06-04' } },
      { op: 'update', entity: 'attachments', id: attachment.id, expectedVersion: attachment.versionAfter, data: { title: 'Charter v2' } },
    ] });
    // a goal and a group a project names are `in_use`
    await written('update_project', { projectRef: 'cov-one', expectedVersion: ((await ok('get_project', { projectRef: 'cov-one' })).data as Body).version, goalIds: [goal.id], groupId: group.id });
    const goalDoc = (await h.db.collection('goals').findOne({ _id: goal.id as never })) as unknown as Body;
    const inUse = await call('apply_changes', { reason, allowDeletes: true, operations: [{ op: 'delete', entity: 'goals', id: goal.id, expectedVersion: goalDoc.version }] });
    expect(inUse.body.code).toBe('in_use');
    await written('update_project', { projectRef: 'cov-one', expectedVersion: ((await ok('get_project', { projectRef: 'cov-one' })).data as Body).version, goalIds: [], groupId: null });
    const fresh = async (collection: string, id: unknown): Promise<number> => ((await h.db.collection(collection).findOne({ _id: id as never })) as unknown as Body).version as number;
    await written('apply_changes', { allowDeletes: true, operations: [
      { op: 'delete', entity: 'goals', id: goal.id, expectedVersion: await fresh('goals', goal.id) },
      { op: 'delete', entity: 'groups', id: group.id, expectedVersion: await fresh('groups', group.id) },
      { op: 'delete', entity: 'events', id: event.id, expectedVersion: await fresh('events', event.id) },
      { op: 'delete', entity: 'attachments', id: attachment.id, expectedVersion: await fresh('attachments', attachment.id) },
    ] });

    // ---- the opened routes of ruling Z13 (MCP-019, MCP-626) -----------------------------------------------------------------
    // delete_project: reason, allowDeletes and the version are mandatory; the dry run writes nothing; undo_change brings it back; restore_project also does
    const cov = ((await ok('get_project', { projectRef: 'cov-two' })).data as Body);
    const args = { projectRef: 'cov-two', expectedVersion: cov.version, allowDeletes: true, reason };
    expect((await call('delete_project', { ...args, reason: undefined })).body.code).toBe('reason_required');
    expect((await call('delete_project', { ...args, allowDeletes: undefined })).body).toMatchObject({ code: 'field_not_permitted', errors: [{ path: '/allowDeletes' }] });
    expect((await call('delete_project', { ...args, expectedVersion: undefined })).body.code).toBe('precondition_required');
    const dry = await ok('delete_project', { ...args, dryRun: true });
    expect(dry.tool).toMatchObject({ applied: false, dryRun: true });
    expect(dry.data.valid).toBe(true);
    expect(((await ok('get_project', { projectRef: 'cov-two' })).data as Body).id).toBe(cov.id);
    const deleted = await ok('delete_project', args);
    expect(deleted.data).toEqual({ id: cov.id, deleted: true });
    expect((await call('get_project', { projectRef: 'cov-two' })).body.code).toBe('not_found');
    expect(((await ok('list_projects', { q: 'Coverage Two' })).data as Body[])).toHaveLength(0);
    expect(await inFeed(deleted.changeSetId)).toBe(true);
    const undone = await ok('undo_change', { changeSetId: deleted.changeSetId, reason });
    expect(undone.tool.applied).toBe(true);
    expect(((await ok('get_project', { projectRef: 'cov-two' })).data as Body).id).toBe(cov.id);
    const redone = await ok('redo_change', { changeSetId: deleted.changeSetId, reason });
    expect(redone.tool.applied).toBe(true);
    expect((await call('get_project', { projectRef: 'cov-two' })).body.code).toBe('not_found');
    const restoreDry = await ok('restore_project', { projectRef: 'cov-two', reason, dryRun: true });
    expect(restoreDry.data.valid).toBe(true);
    const restored = await ok('restore_project', { projectRef: 'cov-two', reason, expectedVersion: 99 });
    expect((restored.data as Body).id).toBe(cov.id);
    expect(await inFeed(restored.changeSetId)).toBe(true);

    // delete_person: in_use while referenced; an unreferenced person is deleted, restored by restore_person, undone by undo_change
    const avery = ((await ok('get_person', { personId: 'Avery' })).data as Body).person as Body;
    expect((await call('delete_person', { personId: 'Avery', expectedVersion: avery.version, allowDeletes: true, reason })).body.code).toBe('in_use');
    const temp = ((await ok('get_person', { personId: 'Temp Person' })).data as Body).person as Body;
    const delPerson = await ok('delete_person', { personId: 'Temp Person', expectedVersion: temp.version, allowDeletes: true, reason });
    expect(delPerson.data).toEqual({ id: temp.id, deleted: true });
    expect((await call('get_person', { personId: 'Temp Person' })).body.code).toBe('not_found');
    await ok('restore_person', { personId: 'Temp Person', reason });
    expect(((await ok('get_person', { personId: 'Temp Person' })).data as Body).person.id).toBe(temp.id);
    const delPerson2 = await ok('delete_person', { personId: 'Temp Person', expectedVersion: (((await ok('get_person', { personId: 'Temp Person' })).data as Body).person as Body).version, allowDeletes: true, reason });
    await ok('undo_change', { changeSetId: delPerson2.changeSetId, reason });
    expect(((await ok('get_person', { personId: 'Temp Person' })).data as Body).person.id).toBe(temp.id);

    expect((await call('undo_change', { changeSetId: 'chs_00000000000000000000000000', reason })).body.code).toBe('not_found');

    // settings: a dry run, then the real call with its previewHash; without the hash nothing is written; the hash of another update is preview_changed
    const settings = (((await ok('get_reference_data', { kinds: ['settings'] })).data as Body).settings as Body);
    const change = { expectedVersion: settings.version, reason, staleDaysDefault: 21 };
    const noHash = await call('update_settings', change);
    expect(noHash.body.code).toBe('precondition_required');
    expect((((await ok('get_reference_data', { kinds: ['settings'] })).data as Body).settings as Body).version).toBe(settings.version);
    const preview = await ok('update_settings', { ...change, dryRun: true });
    expect(preview.data.previewHash).toMatch(/^ph_[0-9a-f]{16}$/);
    expect(preview.data.records[0].changes).toEqual([{ path: '/staleDaysDefault', before: settings.staleDaysDefault, after: 21 }]);
    const other = await ok('update_settings', { ...change, staleDaysDefault: 22, dryRun: true });
    expect((await call('update_settings', { ...change, previewHash: other.data.previewHash })).body.code).toBe('preview_changed');
    const applied = await written('update_settings', { ...change, previewHash: preview.data.previewHash });
    expect((applied.data as Body).version).toBe(settings.version + 1);
    expect((applied.data as Body).staleDaysDefault).toBe(21);
    await ok('undo_change', { changeSetId: applied.changeSetId, reason });
    expect((((await ok('get_reference_data', { kinds: ['settings'] })).data as Body).settings as Body).staleDaysDefault).toBe(settings.staleDaysDefault);
    // horizonNotes and sizeBands are keys too, each previewed first
    const settings2 = (((await ok('get_reference_data', { kinds: ['settings'] })).data as Body).settings as Body);
    for (const patch of [{ horizonNotes: [{ month: '2027-11', note: 'Not planned' }] }, { sizeBands: [{ size: 'XS', maxDays: 6 }, { size: 'S', maxDays: 16 }, { size: 'M', maxDays: 41 }, { size: 'L', maxDays: 91 }, { size: 'XL', maxDays: null }] }]) {
      const version = (((await ok('get_reference_data', { kinds: ['settings'] })).data as Body).settings as Body).version;
      const dryRun = await ok('update_settings', { expectedVersion: version, reason, ...patch, dryRun: true });
      await written('update_settings', { expectedVersion: version, reason, ...patch, previewHash: dryRun.data.previewHash });
    }
    expect(settings2.version).toBeGreaterThan(0);

    // the safeguarded forms stay out of apply_changes (MCP-019): entity_not_allowed, nothing written
    const cov1 = ((await ok('get_project', { projectRef: 'cov-one' })).data as Body);
    for (const operation of [
      { op: 'update', entity: 'settings', id: 'settings', expectedVersion: settings.version, data: { installationName: 'No' } },
      { op: 'delete', entity: 'projects', id: 'cov-one', expectedVersion: cov1.version },
      { op: 'delete', entity: 'people', id: 'Temp Person', expectedVersion: 1 },
      { op: 'update', entity: 'projects', id: 'cov-one', expectedVersion: cov1.version, data: { deletedAt: null } },
    ]) {
      const refused = await call('apply_changes', { reason, allowDeletes: true, operations: [operation] });
      expect(refused.body.code, JSON.stringify(operation)).toBe('entity_not_allowed');
    }
    // plan.explain, users and tokens have no tool (MCP-209)
    for (const name of registered) expect(name).not.toMatch(/explain|user|token|audit/);
  });
});
