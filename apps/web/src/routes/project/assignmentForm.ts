// R2-PAGE step 5: people on the project: add a person, their allocation % and role edited in place, remove. Pure logic only (no React, no I/O).
// OWN-D128: an assignment has no dates. OWN-D54: capacity is read-only here (the Team page).
import { conflictInDialog, entryFailure } from '../../components/entry/failure.ts';
import type { EntryFailure } from '../../components/entry/failure.ts';
import type { FieldParse } from '../../components/entry/fieldParse.ts';
import { numberText, parsePercentInput } from '../../components/entry/numberInput.ts';
import type { PreviewOp } from '../../components/entry/preview.ts';
import type { AssignmentBody } from './entryWrites.ts';
import type { Assignment } from './project.ts';

export interface AssignmentValues extends Record<string, string> { personId: string; allocation: string; role: string }
export type AssignmentField = keyof AssignmentValues & string;
export type AssignmentErrors = Partial<Record<AssignmentField, string>>;

export const EMPTY_ASSIGNMENT: AssignmentValues = { personId: '', allocation: '', role: '' };

/** UI-038: `20%` is 20, `0` is 0 with the hint, empty is no allocation, above 100 and a range are refused and never sent. */
export function parseAllocation(text: string): FieldParse<number | null> {
  const parsed = parsePercentInput(text);
  if (!parsed.ok) return parsed;
  return parsed.hint ? { ok: true, value: parsed.value, note: parsed.hint } : { ok: true, value: parsed.value };
}

export function parseRole(text: string): FieldParse<string | null> {
  const value = text.normalize('NFC').trim();
  return { ok: true, value: value === '' ? null : value };
}

/** The allocation as the page shows it and as the editor opens with it. */
export const allocationText = (value: number | null): string => (value === null ? '' : `${numberText(value)}%`);

/** OWN-D82: what the Edit dialog opens with: the texts the cells edited in place open with. */
export const valuesOf = (assignment: Pick<Assignment, 'personId' | 'allocationPercent' | 'role'>): AssignmentValues => ({ personId: assignment.personId, allocation: allocationText(assignment.allocationPercent), role: assignment.role ?? '' });

/** The people the Add dialog offers: active, not deleted, not on the project yet, by name. */
export function personOptions(people: readonly { id: string; name: string; active: boolean; deletedAt?: string | null }[], assigned: readonly Pick<Assignment, 'personId'>[]): { value: string; label: string }[] {
  const taken = new Set(assigned.map((assignment) => assignment.personId));
  return people
    .filter((person) => person.active && !person.deletedAt && !taken.has(person.id))
    .map((person) => ({ value: person.id, label: person.name }))
    .sort((a, b) => a.label.localeCompare(b.label, 'en'));
}

export function validateAssignment(values: AssignmentValues): AssignmentErrors {
  const errors: AssignmentErrors = {};
  if (values.personId === '') errors.personId = 'Choose a person.';
  const allocation = parseAllocation(values.allocation);
  if (!allocation.ok) errors.allocation = allocation.error;
  return errors;
}

/** The wire values of a valid form. */
export function bodyOf(values: AssignmentValues): AssignmentBody {
  const allocation = parseAllocation(values.allocation);
  const role = parseRole(values.role);
  return { personId: values.personId, allocationPercent: allocation.ok ? allocation.value : null, role: role.ok ? role.value : null };
}

/** OWN-D82: only the fields that differ from the stored assignment; empty when nothing changed. The person is never among them. */
export function changedFields(stored: Pick<Assignment, 'allocationPercent' | 'role'>, values: AssignmentValues): Partial<Pick<AssignmentBody, 'allocationPercent' | 'role'>> {
  const next = bodyOf(values);
  const patch: Partial<Pick<AssignmentBody, 'allocationPercent' | 'role'>> = {};
  if (values.allocation.trim() !== allocationText(stored.allocationPercent) && next.allocationPercent !== stored.allocationPercent) patch.allocationPercent = next.allocationPercent;
  if (next.role !== stored.role) patch.role = next.role;
  return patch;
}

const FIELD_OF_CODE: Record<string, AssignmentField> = {
  'assignment.person_unknown': 'personId',
  'assignment.person_duplicate': 'personId', // OWN-D128
  'assignment.allocation_invalid': 'allocation',
  'value.precision_exceeded': 'allocation',
};

export function assignmentFailure(error: unknown, action: 'save' | 'delete'): EntryFailure<AssignmentField> {
  return entryFailure<AssignmentField>(error, { noun: 'assignment', action, fieldOfCode: FIELD_OF_CODE, fields: ['personId', 'role'] });
}

/** OWN-D82: a refusal in the Edit dialog, which has no person field: what is wrong with the person is said above the fields. */
export function editFailure(error: unknown, action: 'save' | 'delete'): EntryFailure<AssignmentField> {
  const failure = conflictInDialog(assignmentFailure(error, action), action);
  const { personId, ...fields } = failure.fields;
  return personId === undefined ? failure : { ...failure, message: [failure.message, personId].filter(Boolean).join(' '), fields };
}

/** A refusal in the Remove confirmation. */
export const removeFailure = (error: unknown, action: 'save' | 'delete'): EntryFailure<AssignmentField> => conflictInDialog(assignmentFailure(error, action), 'remove');

/** A refusal of one cell edited in place: the cell's own message, or the general one. */
export function cellFailure(error: unknown, field: 'allocation' | 'role'): EntryFailure {
  const failure = assignmentFailure(error, 'save');
  const own = failure.fields[field] ?? (failure.message === '' ? Object.values(failure.fields)[0] : undefined);
  return own === undefined ? failure : { ...failure, message: own, fields: {} };
}

/** "It is now …" of a version conflict on a cell, from the assignment the refusal carried. */
export function currentCellText(field: 'allocation' | 'role', current: Record<string, unknown>): string | null {
  if (field === 'allocation') {
    if (!('allocationPercent' in current)) return null;
    const value = current.allocationPercent;
    return value === null ? 'no allocation' : typeof value === 'number' ? allocationText(value) : null;
  }
  if (!('role' in current)) return null;
  return current.role === null ? '' : typeof current.role === 'string' ? current.role : null;
}

/** The `changes.preview` operation of the same write: an allocation moves the People rate, and with it the End date. A role never does. */
export function assignmentPreview(action: { kind: 'add'; projectId: string; body: AssignmentBody } | { kind: 'allocation'; assignment: Pick<Assignment, 'id' | 'version'>; allocationPercent: number | null } | { kind: 'delete'; assignment: Pick<Assignment, 'id' | 'version' | 'allocationPercent'> }): PreviewOp[] | null {
  if (action.kind === 'add') return action.body.personId === '' || action.body.allocationPercent === null || action.body.allocationPercent === undefined ? null : [{ op: 'create', entity: 'assignments', data: { projectId: action.projectId, ...action.body } }];
  if (action.kind === 'allocation') return [{ op: 'update', entity: 'assignments', id: action.assignment.id, expectedVersion: action.assignment.version, data: { allocationPercent: action.allocationPercent } }];
  return action.assignment.allocationPercent === null ? null : [{ op: 'delete', entity: 'assignments', id: action.assignment.id, expectedVersion: action.assignment.version }];
}
