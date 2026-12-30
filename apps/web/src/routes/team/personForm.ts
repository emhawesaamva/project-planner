// OWN-D132 (OWN-D124): the pure part of Add, Edit and Delete a person on Team. The fields are the ones the page shows: name, kind, company, status.
import type { components } from '../../api/generated/schema';
import { ApiError } from '../../api/errors.ts';
import { labelOf } from '../../components/labels.ts';
import { conflictInDialog, entryFailure } from '../../components/entry/failure.ts';
import type { EntryFailure } from '../../components/entry/failure.ts';
import type { PreviewData, PreviewOp } from '../../components/entry/preview.ts';
import { serverText } from '../../dates.ts';
import { CELLS_NAMED, loadSentence, monthLabel } from './capacityForm.ts';
import type { LoadImpact } from './capacityForm.ts';
import type { TeamPerson } from './team.ts';

export type PersonBody = Pick<components['schemas']['PeopleCreateRequest'], 'name' | 'kind'> & { company: string | null; active: boolean };
export type PersonPatch = Partial<PersonBody> & { email?: null };
export interface PersonValues extends Record<string, string> { name: string; kind: string; company: string; status: string }
export type PersonField = keyof PersonValues & string;

export const PERSON_KINDS = ['team', 'consultant', 'project-manager', 'placeholder', 'stakeholder'] as const;
export const KIND_OPTIONS = PERSON_KINDS.map((kind) => ({ value: kind as string, label: labelOf('person.kind', kind) }));
export const STATUS_OPTIONS = [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }];

export const EMPTY_PERSON: PersonValues = { name: '', kind: 'team', company: '', status: 'active' };
export const personValues = (person: Pick<TeamPerson, 'name' | 'kind' | 'company' | 'active'>): PersonValues => ({ name: person.name, kind: person.kind, company: person.company ?? '', status: person.active === false ? 'inactive' : 'active' });
export const validatePerson = (values: PersonValues): Partial<Record<PersonField, string>> => (values.name.trim() === '' ? { name: 'Enter a name.' } : {});
export const personBody = (values: PersonValues): PersonBody => ({
  name: values.name.normalize('NFC').trim(), kind: values.kind as PersonBody['kind'], company: values.company.trim() === '' ? null : values.company.trim(), active: values.status !== 'inactive',
});
/** Only what differs from the person as the dialog opened. */
export function personPatch(opened: Pick<TeamPerson, 'name' | 'kind' | 'company' | 'active'>, values: PersonValues): PersonPatch {
  const before = personBody(personValues(opened));
  return Object.fromEntries(Object.entries(personBody(values)).filter(([key, value]) => value !== before[key as keyof PersonBody])) as PersonPatch;
}

/**
 * OWN-D165: a planned hire has no e-mail address (the server refuses one, DM-141) and Team has no field for it, so a person who is made one loses the
 * stored address in the same save. The form says so first; the address itself is never shown.
 */
const losesEmail = (person: Pick<TeamPerson, 'email'>, kind: string | undefined): boolean => kind === 'placeholder' && typeof person.email === 'string';
export const withoutEmail = (person: Pick<TeamPerson, 'email'>, patch: PersonPatch): PersonPatch => (losesEmail(person, patch.kind) ? { ...patch, email: null } : patch);
export const emailNote = (person: Pick<TeamPerson, 'email'>, kind: string): string | null => (losesEmail(person, kind) ? 'A planned hire has no e-mail address. Saving removes the one stored for this person.' : null);

/** Only the kind and the status can move an End date or a load; anything else is not previewed. */
export function personOperation(person: { id: string; version: number }, patch: PersonPatch): PreviewOp[] | null {
  const data = { ...(patch.kind === undefined ? {} : { kind: patch.kind }), ...(patch.active === undefined ? {} : { active: patch.active }), ...(patch.email === undefined ? {} : { email: patch.email }) };
  return Object.keys(data).length === 0 ? null : [{ op: 'update', entity: 'people', id: person.id, expectedVersion: person.version, data }];
}

/** Owner 2026-12-30: a project manager is never over-allocated, so a change of kind can change that alone, with the same figure before and after: "Avery is no longer over-allocated in Jan 27, Feb 27". */
function kindSentences(load: Pick<LoadImpact, 'changedCells'>): string[] {
  const flagOnly = load.changedCells.filter((cell) => cell.before === cell.after && cell.overBefore !== cell.overAfter);
  const figures = load.changedCells.filter((cell) => !flagOnly.includes(cell));
  const said = [true, false].flatMap((becomes) => {
    const cells = flagOnly.filter((cell) => cell.overAfter === becomes);
    const more = cells.length - CELLS_NAMED;
    return cells[0] ? [`${cells[0].name} ${becomes ? 'becomes' : 'is no longer'} over-allocated in ${cells.slice(0, CELLS_NAMED).map((cell) => monthLabel(cell.ym)).join(', ')}${more > 0 ? ` and ${more} more` : ''}`] : [];
  });
  return figures.length === 0 && said.length > 0 ? said : [loadSentence({ changedCells: figures }), ...said];
}

const SAID_BEFORE = ['person.inactive_assigned', 'person.stakeholder_assigned'];
/** What the preview says before the End dates: the projects that lose the person, the load that changes. */
export function personSentences(preview: Pick<PreviewData, 'warnings'> & { impact: Pick<NonNullable<PreviewData['impact']>, 'load'> | null }): string[] {
  const warnings = preview.warnings.filter((warning) => SAID_BEFORE.includes(warning.code)).map((warning) => serverText(warning.message).replace(/\.$/, ''));
  return [...warnings, ...(preview.impact === null ? [] : kindSentences(preview.impact.load))];
}

export function personFailure(error: unknown, action: 'save' | 'delete'): EntryFailure<PersonField> {
  if (error instanceof ApiError && error.code === 'duplicate') return { message: '', fields: { name: 'This name is already used.' }, conflict: false, current: null };
  return conflictInDialog(entryFailure<PersonField>(error, { noun: 'person', action, fields: ['name', 'kind', 'company'] }), action);
}

/** The refusal of a delete while something names the person (409 `in_use`). Null for any other failure. The server's own sentence when only a deleted project holds them. */
export function personInUse(error: unknown, name: string): string | null {
  if (!(error instanceof ApiError) || error.code !== 'in_use') return null;
  const text = error.errors?.[0]?.message ?? error.detail;
  if (text.includes('deleted project')) return `${name} was not deleted. ${serverText(text)}`;
  return `${name} was not deleted: they are on a project, own a dependency or are linked to a sign-in.`;
}
