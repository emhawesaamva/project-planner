// R3-FLUENT (OWN-D138, UI-706): the follow-ups of a milestone that is done and of a project that is closed. Synthetic values only.
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/errors.ts';
import { doneOperations, doneSaid, followFailure, followFields, followInitial, followOperations, followSaid, hasFollowUps } from './followUps.ts';
import type { DoneItem, FollowUps } from './followUps.ts';

const found: FollowUps = {
  dependencies: [{ id: 'd1', version: 2, title: 'Room booked', project: null }, { id: 'd2', version: 5, title: 'New API', project: 'Beta' }],
  tasks: [{ id: 't1', version: 1, name: 'Test it' }, { id: 't2', version: 3, name: 'Write it up' }],
};
const item: DoneItem = { id: 'm1', version: 4, kind: 'milestone', name: 'Go-live', date: '2027-02-10', plannedDate: '2027-02-12' };
const calculated: DoneItem = { ...item, date: null };

describe('R3-FLUENT follow-ups', () => {
  it('OWN-D140 [unit] the dependencies are ticked at the start, the tasks never; for a project that delivers nothing no dependency is (OWN-D142) and the hint says so', () => {
    expect(hasFollowUps({ dependencies: [], tasks: [] })).toBe(false);
    expect(hasFollowUps({ dependencies: [], tasks: found.tasks })).toBe(true);
    expect(followInitial(found, true)).toEqual({ dependencies: 'd1,d2', tasks: '' });
    expect(followInitial(found, false)).toEqual({ dependencies: '', tasks: '' });
    const fields = followFields(found, true);
    expect(fields.map((field) => field.label)).toEqual(['Resolve the 2 open dependencies that wait on it', 'Mark its 2 open tasks done']);
    expect(fields[0]?.options).toEqual([{ value: 'd1', label: 'Room booked' }, { value: 'd2', label: 'New API (Beta)' }]);
    expect(followFields(found, false)[0]?.hint).toContain('will not deliver');
    expect(followFields({ dependencies: found.dependencies.slice(0, 1), tasks: [] }, true).map((field) => field.label)).toEqual(['Resolve the open dependency that waits on it']);
  });

  it('OWN-D140 [unit] one change set: the status first, then only what is ticked, each with its version; no finish date of a task and no resolved date is sent', () => {
    expect(doneOperations(item, found, { dependencies: 'd2', tasks: 't1' })).toEqual([
      { op: 'update', entity: 'milestones', id: 'm1', expectedVersion: 4, data: { status: 'done' } },
      { op: 'update', entity: 'dependencies', id: 'd2', expectedVersion: 5, data: { status: 'resolved' } },
      { op: 'update', entity: 'tasks', id: 't1', expectedVersion: 1, data: { status: 'done' } },
    ]);
    expect(followOperations(found, { dependencies: 'gone', tasks: '' })).toEqual([]);
  });

  it('OWN-D140 [unit] a calculated milestone keeps the day it shows: it is sent when its tasks are marked done in the same change set, and left to the server otherwise (OWN-D88)', () => {
    expect(doneOperations(calculated, found, { dependencies: '', tasks: 't1' })[0]).toMatchObject({ data: { status: 'done', date: '2027-02-12' } });
    expect(doneOperations(calculated, found, { dependencies: 'd1', tasks: '' })[0]).toMatchObject({ data: { status: 'done' } });
    expect(doneOperations({ ...calculated, plannedDate: null }, found, { dependencies: '', tasks: 't1' })[0]).toEqual({ op: 'update', entity: 'milestones', id: 'm1', expectedVersion: 4, data: { status: 'done' } });
  });

  it('OWN-D140 [unit] the toast says the status, a date that was set, and what followed', () => {
    const both = doneOperations(item, found, { dependencies: 'd1', tasks: 't1,t2' });
    expect(doneSaid(item, both, []).said).toBe('Milestone "Go-live" marked done. 1 dependency resolved, 2 tasks marked done.');
    expect(doneSaid(item, doneOperations(item, found, { dependencies: '', tasks: '' }), []).said).toBe('Milestone "Go-live" marked done.');
    expect(doneSaid(calculated, doneOperations(calculated, found, { dependencies: '', tasks: 't1' }), []).said).toBe('Milestone "Go-live" marked done. Its date is set to 2/12/27. 1 task marked done.');
    expect(doneSaid(calculated, doneOperations(calculated, found, { dependencies: 'd1', tasks: '' }), [{ entity: 'milestones', id: 'm1', field: 'date', before: null, after: '2027-02-12' }]).said).toContain('Its date is set to 2/12/27.');
    expect(followSaid([])).toBe('');
  });

  it('OWN-D140 [unit] a record that changed or went meanwhile saves nothing and says what to do', () => {
    expect(followFailure(new ApiError(409, { status: 409, code: 'version_conflict' } as never, null, null), 'milestone')).toMatchObject({ conflict: true, message: expect.stringContaining('Save again') as string });
    expect(followFailure(new ApiError(404, null, null, null), 'milestone').message).toContain('no longer exists. Nothing was saved.');
  });
});
