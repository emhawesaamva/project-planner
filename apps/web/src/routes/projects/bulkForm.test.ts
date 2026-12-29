import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/errors.ts';
import { BULK_VALUES, NOTHING, bulkFailure, bulkOperations, canBecome, validateBulk } from './bulkForm.ts';
import type { BulkRow, BulkValues } from './bulkForm.ts';
import { heldText } from './deleteInfo.ts';
import { editableField } from './cells.tsx';

const row = (patch: Partial<BulkRow> = {}): BulkRow => ({ id: 'p1', version: 3, title: 'Alpha', groupId: null, goalIds: ['g1'], health: 'on-track', tags: ['core'], lifecycle: 'active', ...patch });
const values = (patch: Partial<BulkValues>): BulkValues => ({ ...BULK_VALUES, ...patch }) as BulkValues;

describe('OWN-D112 bulk edit', () => {
  it('OWN-D112 [unit] one update per project that changes, with its version and only what differs; what a project already has is not sent', () => {
    const rows = [row(), row({ id: 'p2', version: 7, title: 'Beta', groupId: 'grp', tags: [], lifecycle: 'paused' })];
    expect(bulkOperations(rows, values({ groupId: 'grp', addTags: 'Infra', lifecycle: 'paused' }))).toEqual([
      { op: 'update', entity: 'projects', id: 'p1', expectedVersion: 3, data: { groupId: 'grp', tags: ['core', 'infra'], lifecycle: 'paused' } },
      { op: 'update', entity: 'projects', id: 'p2', expectedVersion: 7, data: { tags: ['infra'] } },
    ]);
    expect(bulkOperations(rows, values({ groupId: 'none' }))).toEqual([{ op: 'update', entity: 'projects', id: 'p2', expectedVersion: 7, data: { groupId: null } }]);
    expect(bulkOperations([row({ goalIds: ['g1', 'g2'] })], values({ addGoals: 'g3', removeGoals: 'g1' }))[0]).toMatchObject({ data: { goalIds: ['g2', 'g3'] } });
  });

  it('OWN-D112 [unit] a status is set only when every selected project may take it, and a closed project is never reopened in bulk', () => {
    expect(canBecome(row(), 'paused')).toBe(true);
    expect(canBecome(row({ lifecycle: 'proposed' }), 'paused')).toBe(false);
    expect(canBecome(row({ lifecycle: 'complete' }), 'active')).toBe(false); // the engine's table allows it: that is a reopen
    expect(validateBulk([row(), row({ id: 'p2', title: 'Old', lifecycle: 'complete' })], values({ lifecycle: 'paused' })).lifecycle).toContain('"Old"');
  });

  it('OWN-D112 [unit] a form that changes nothing is not sent, and what contradicts itself is said', () => {
    expect(validateBulk([row()], BULK_VALUES)).toEqual({ groupId: NOTHING });
    expect(validateBulk([row()], values({ addTags: 'core' }))).toEqual({ groupId: NOTHING });
    expect(validateBulk([row()], values({ addTags: 'x', removeTags: 'x' })).removeTags).toMatch(/both/);
    expect(validateBulk([row()], values({ addTags: 'not_a_tag' })).addTags).toMatch(/not a tag/);
  });

  it('OWN-D112 [unit] a version conflict names the project of the refused operation', () => {
    const rows = [row(), row({ id: 'p2', title: 'Beta' })];
    const operations = bulkOperations(rows, values({ health: 'at-risk' }));
    const failure = bulkFailure(new ApiError(409, { status: 409, code: 'version_conflict', operationIndex: 1 } as never, null, null), operations, rows);
    expect(failure.message).toContain('Someone changed "Beta"');
    expect(failure.conflict).toBe(true);
  });
});

describe('OWN-D112 delete and cells', () => {
  it('OWN-D112 [unit] the pre-flight counts what the project holds, deadlines apart from milestones', () => {
    const none = { project: {}, milestones: [], tasks: [], waits: [], assignments: [], dependencies: [] };
    expect(heldText(none)).toBe('It holds no tasks, milestones, people or dependencies.');
    expect(heldText({ ...none, project: { attachments: [{}] }, tasks: [{}, {}] as never, milestones: [{ kind: 'milestone' }, { kind: 'deadline' }] as never, assignments: [{}] as never }))
      .toBe('Deleted with it: 2 tasks, 1 milestone, 1 deadline, 1 person on it and 1 attachment.');
  });

  it('OWN-D112 [unit] a cell is edited only where the value is entered: no End date of a work project, no size that comes from the tasks, none of an event', () => {
    const work = { type: 'work' as const, lifecycle: 'active', schedule: { sizeSource: 'entered' } as never };
    expect(editableField('scope', work)).toBe('sizeDays');
    expect(editableField('end', work)).toBeNull();
    expect(editableField('scope', { ...work, schedule: { sizeSource: 'tasks' } as never })).toBeNull();
    expect(editableField('remaining', { ...work, schedule: { sizeSource: 'tasks' } as never })).toBeNull();
    expect(editableField('end', { type: 'event', lifecycle: 'active', schedule: null })).toBe('finishDate');
    expect(editableField('scope', { type: 'event', lifecycle: 'active', schedule: null })).toBeNull();
    // OWN-D178: a completed project has no remaining work to enter; its Scope is still what it was
    expect(['remaining', 'scope'].map((key) => editableField(key as 'remaining', { ...work, lifecycle: 'complete' }))).toEqual([null, 'sizeDays']);
    expect(editableField('remaining', work)).toBe('remainingDays');
    for (const key of ['key', 'type', 'deadline', 'rate', 'people', 'work', 'next', 'updated', 'status'] as const) expect(editableField(key, work), key).toBeNull();
  });
});
