// R2-PAGE step 5: the pure logic of the people (assignments) entry. Synthetic values only.
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/errors.ts';
import { EMPTY_ASSIGNMENT, allocationText, assignmentFailure, assignmentPreview, bodyOf, cellFailure, changedFields, currentCellText, editFailure, parseAllocation, parseRole, personOptions, validateAssignment, valuesOf } from './assignmentForm.ts';

const problem = (status: number, code: string, errors: { code: string; message: string; path: string }[] = [], extra: object = {}) =>
  new ApiError(status, { code, title: 'T', detail: 'Detail.', errors: errors.map((e) => ({ source: 'body' as const, ...e })), ...extra }, null, null);

describe('OWN-D82 the Edit person on project dialog', () => {
  const stored = { personId: 'per_1', allocationPercent: 20, role: 'Tester' };
  it('[unit] opens with what is stored and sends nothing when nothing changed, also when the same number is written another way', () => {
    expect(valuesOf(stored)).toEqual({ personId: 'per_1', allocation: '20%', role: 'Tester' });
    expect(valuesOf({ personId: 'per_1', allocationPercent: null, role: null })).toEqual({ personId: 'per_1', allocation: '', role: '' });
    expect(changedFields(stored, valuesOf(stored))).toEqual({});
    expect(changedFields(stored, { personId: 'per_1', allocation: ' 20 ', role: ' Tester ' })).toEqual({});
    expect(changedFields({ allocationPercent: null, role: null }, { personId: 'per_1', allocation: '', role: ' ' })).toEqual({});
  });
  it('[unit] sends only the changed fields, never the person; cleared fields are sent as null', () => {
    expect(changedFields(stored, { personId: 'per_2', allocation: '35%', role: 'Tester' })).toEqual({ allocationPercent: 35 });
    expect(changedFields(stored, { personId: 'per_1', allocation: '20%', role: 'Lead' })).toEqual({ role: 'Lead' });
    expect(changedFields(stored, { personId: 'per_1', allocation: '', role: '' })).toEqual({ allocationPercent: null, role: null });
    expect(changedFields(stored, { personId: 'per_1', allocation: '0', role: 'Tester' })).toEqual({ allocationPercent: 0 });
  });
  it('[unit] a refusal about the person is said above the fields, as the dialog has no person field', () => {
    const failure = editFailure(problem(422, 'validation_failed', [{ code: 'assignment.person_unknown', message: 'No such person.', path: '/personId' }, { code: 'assignment.allocation_invalid', message: 'Too much.', path: '/allocationPercent' }]), 'save');
    expect(failure.message).toBe('No such person.');
    expect(failure.fields).toEqual({ allocation: 'Too much.' });
    expect(editFailure(problem(409, 'version_conflict'), 'save')).toMatchObject({ conflict: true, message: 'Someone changed this since you opened it. Save again to keep your values, or Cancel to see theirs.' });
  });
});

describe('people on the project (R2-PAGE step 5)', () => {
  it('P04/AC-17 [unit] 20% stores 20; 0 stores 0 with the hint; empty is no allocation; 120 and a range are refused inline and never sent', () => {
    expect(parseAllocation('20%')).toEqual({ ok: true, value: 20 });
    expect(parseAllocation('0')).toEqual({ ok: true, value: 0, note: 'An allocation of 0 counts nothing; clear it instead?' });
    expect(parseAllocation('')).toEqual({ ok: true, value: null });
    expect(parseAllocation('120')).toEqual({ ok: false, error: "An allocation can't be more than 100%." });
    expect(parseAllocation('10-20')).toEqual({ ok: false, error: 'Allocation is a single number from 0 to 100' });
    expect(validateAssignment({ personId: 'per_1', allocation: '120', role: '' })).toEqual({ allocation: "An allocation can't be more than 100%." });
    expect(validateAssignment(EMPTY_ASSIGNMENT)).toEqual({ personId: 'Choose a person.' });
  });
  it('S04/4 [unit] 15% typed in the cell is 15, and the cell shows 15% again', () => {
    expect(parseAllocation('15%')).toEqual({ ok: true, value: 15 });
    expect(allocationText(15)).toBe('15%');
    expect(allocationText(12.5)).toBe('12.5%');
    expect(allocationText(null)).toBe('');
  });
  it('S04/5 [unit] a conflict on the allocation says so and reads the current value from the assignment the refusal carried', () => {
    const failure = cellFailure(problem(409, 'version_conflict', [], { current: { id: 'asg_1', allocationPercent: 40, role: 'Lead', version: 5 } }), 'allocation');
    expect(failure.conflict).toBe(true);
    expect(failure.message).toBe('Someone changed this since you opened it.');
    expect(currentCellText('allocation', failure.current ?? {})).toBe('40%');
    expect(currentCellText('role', failure.current ?? {})).toBe('Lead');
    expect(currentCellText('allocation', { allocationPercent: null })).toBe('no allocation');
    expect(currentCellText('allocation', {})).toBeNull();
  });
  it('the Add dialog sends the person, the allocation and the role, and no dates (OWN-D128)', () => {
    expect(bodyOf({ personId: 'per_1', allocation: '20%', role: ' Tester ' })).toEqual({ personId: 'per_1', allocationPercent: 20, role: 'Tester' });
    expect(bodyOf({ personId: 'per_1', allocation: '', role: '' })).toEqual({ personId: 'per_1', allocationPercent: null, role: null });
    expect(parseRole('  ')).toEqual({ ok: true, value: null });
  });
  it('offers the active people who are not on the project yet, by name', () => {
    const people = [{ id: 'p1', name: 'Devon', active: true }, { id: 'p2', name: 'Avery', active: true }, { id: 'p3', name: 'Gone', active: false }, { id: 'p4', name: 'Deleted', active: true, deletedAt: '2026-01-01T00:00:00Z' }, { id: 'p5', name: 'Blake', active: true }];
    expect(personOptions(people, [{ personId: 'p2' }])).toEqual([{ value: 'p5', label: 'Blake' }, { value: 'p1', label: 'Devon' }]);
  });
  it('previews what moves the People rate: an allocation added, changed or removed; never a person with no allocation', () => {
    expect(assignmentPreview({ kind: 'add', projectId: 'prj_1', body: { personId: 'per_1', allocationPercent: 20, role: null } })).toEqual([{ op: 'create', entity: 'assignments', data: { projectId: 'prj_1', personId: 'per_1', allocationPercent: 20, role: null } }]);
    expect(assignmentPreview({ kind: 'add', projectId: 'prj_1', body: { personId: 'per_1', allocationPercent: null, role: null } })).toBeNull();
    expect(assignmentPreview({ kind: 'add', projectId: 'prj_1', body: { personId: '', allocationPercent: 20, role: null } })).toBeNull();
    expect(assignmentPreview({ kind: 'allocation', assignment: { id: 'asg_1', version: 2 }, allocationPercent: 15 })).toEqual([{ op: 'update', entity: 'assignments', id: 'asg_1', expectedVersion: 2, data: { allocationPercent: 15 } }]);
    expect(assignmentPreview({ kind: 'delete', assignment: { id: 'asg_1', version: 2, allocationPercent: 50 } })).toEqual([{ op: 'delete', entity: 'assignments', id: 'asg_1', expectedVersion: 2 }]);
    expect(assignmentPreview({ kind: 'delete', assignment: { id: 'asg_1', version: 2, allocationPercent: null } })).toBeNull();
  });
  it('a refusal is pinned to its field: an unknown person, an invalid allocation (the server\'s message unchanged)', () => {
    expect(assignmentFailure(problem(422, 'validation', [{ code: 'assignment.person_unknown', message: 'Unknown person.', path: '/personId' }]), 'save').fields).toEqual({ personId: 'Unknown person.' });
    expect(assignmentFailure(problem(422, 'validation', [{ code: 'assignment.allocation_invalid', message: 'Allocation is a single number from 0 to 100', path: '/allocationPercent' }]), 'save').fields).toEqual({ allocation: 'Allocation is a single number from 0 to 100' });
    expect(cellFailure(problem(422, 'validation', [{ code: 'assignment.allocation_invalid', message: 'Allocation is a single number from 0 to 100', path: '/allocationPercent' }]), 'allocation').message).toBe('Allocation is a single number from 0 to 100');
    expect(cellFailure(problem(403, 'forbidden'), 'role').message).toBe('You do not have permission to change this assignment.');
  });
});
