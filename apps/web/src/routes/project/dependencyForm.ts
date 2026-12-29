// R2-PAGE step 6: the add / edit form of a dependency and its resolve, after `waitForm.ts`. Pure logic only (no React, no I/O).
// A dependency has a type, a title, for a project dependency a target (a project and, when wanted, one of its milestones), the milestone of this
// project it is needed for, a needed-by date and an owner (a person, or a name as text). An edit sends only what changed, so a needed-by date
// that follows its milestone keeps following it.
import { conflictInDialog, entryFailure } from '../../components/entry/failure.ts';
import type { Again, EntryFailure } from '../../components/entry/failure.ts';
import { dateFieldText, parseDateField } from '../../components/entry/fieldParse.ts';
import type { FieldParse } from '../../components/entry/fieldParse.ts';
import type { DateContext } from '../../components/entry/dateInput.ts';
import { labelOf } from '../../components/labels.ts';
import { formatDate } from '../../dates.ts';
import type { DependencyBody, DependencyPatch } from './entryWrites.ts';
import { milestoneLabel, milestoneOrder } from './project.ts';
import type { Dependency, Milestone } from './project.ts';

export const DEPENDENCY_TYPES = ['project', 'decision', 'stakeholder', 'vendor', 'staffing', 'event', 'blocker', 'task'] as const;
export type DependencyType = (typeof DEPENDENCY_TYPES)[number];

/** In the pickers: a target the reader may not see (it is kept as it is), and an owner typed as text. */
export const RESTRICTED = '__restricted';
/** OWN-D148: a target that is archived (it is kept as it is, and stays on offer as "Archived project"). */
export const ARCHIVED = '__archived';
export const OWNER_TEXT = '__text';

export interface DependencyValues extends Record<string, string> {
  type: string; title: string; targetProjectId: string; targetMilestoneId: string; milestoneId: string; needBy: string; owner: string; ownerText: string;
  /** P6 (OWN-D77): only on the form of a resolved dependency. */
  resolvedOn: string;
}
export type DependencyField = keyof DependencyValues & string;
export type DependencyErrors = Partial<Record<DependencyField, string>>;
type Stored = Pick<Dependency, 'type' | 'title' | 'target' | 'milestoneId' | 'needBy' | 'ownerId' | 'ownerText'> & Partial<Pick<Dependency, 'status' | 'resolvedOn'>>;
type Dates = Pick<DateContext, 'today' | 'fiscalYearStartMonth'>;

export const EMPTY_DEPENDENCY: DependencyValues = { type: 'project', title: '', targetProjectId: '', targetMilestoneId: '', milestoneId: '', needBy: '', owner: '', ownerText: '', resolvedOn: '' };

const targetOf = (stored: Stored): { projectId: string; milestoneId: string | null } | 'restricted' | 'archived' | null => {
  if (stored.target === null || stored.target === undefined) return null;
  if (stored.target.archived === true) return 'archived';
  return typeof stored.target.projectId === 'string' ? { projectId: stored.target.projectId, milestoneId: stored.target.milestoneId ?? null } : 'restricted';
};

export function valuesOf(stored: Stored): DependencyValues {
  const target = targetOf(stored);
  return {
    type: stored.type,
    title: stored.title,
    targetProjectId: target === null ? '' : target === 'restricted' ? RESTRICTED : target === 'archived' ? ARCHIVED : target.projectId,
    targetMilestoneId: target !== null && target !== 'restricted' && target !== 'archived' ? target.milestoneId ?? '' : '',
    milestoneId: stored.milestoneId ?? '',
    needBy: dateFieldText(stored.needBy),
    owner: stored.ownerId !== null ? stored.ownerId : stored.ownerText ? OWNER_TEXT : '',
    ownerText: stored.ownerId === null ? stored.ownerText ?? '' : '',
    resolvedOn: dateFieldText(stored.resolvedOn),
  };
}

export const typeOptions = (): { value: string; label: string }[] => DEPENDENCY_TYPES.map((value) => ({ value, label: labelOf('dependency.type', value) }));

/** The target projects on offer: every visible project but this one; a restricted target stays on offer as "Restricted project" (P04-AC-18). */
export function targetOptions(projects: readonly { id: string; title: string }[], ownProjectId: string, current: string): { value: string; label: string }[] {
  const options = [{ value: '', label: 'No target project' }, ...projects.filter((project) => project.id !== ownProjectId).map((project) => ({ value: project.id, label: project.title }))];
  if (current === RESTRICTED) options.push({ value: RESTRICTED, label: 'Restricted project' });
  else if (current === ARCHIVED) options.push({ value: ARCHIVED, label: 'Archived project' });
  else if (current !== '' && !options.some((option) => option.value === current)) options.push({ value: current, label: 'Restricted project' });
  return options;
}

/** The milestones and deadlines of a project as picker options, milestones first in table order. */
export function milestoneChoices(milestones: readonly Pick<Milestone, 'id' | 'number' | 'name' | 'kind'>[], none: string): { value: string; label: string }[] {
  const ordered = [...milestones.filter((m) => m.kind === 'milestone').sort((a, b) => (a.number ?? 0) - (b.number ?? 0)), ...milestones.filter((m) => m.kind !== 'milestone')];
  return [{ value: '', label: none }, ...ordered.map((m) => ({ value: m.id, label: m.kind === 'milestone' ? milestoneLabel(m) : `${m.name} (deadline)` }))];
}
export const ownMilestoneChoices = (milestones: readonly Milestone[]): { value: string; label: string }[] =>
  milestoneChoices([...milestoneOrder(milestones.filter((m) => m.kind === 'milestone')), ...milestones.filter((m) => m.kind !== 'milestone')], 'No milestone');

export function ownerOptions(people: readonly { id: string; name: string; active: boolean; deletedAt?: string | null }[], current: string): { value: string; label: string }[] {
  const listed = people.filter((person) => (person.active && !person.deletedAt) || person.id === current).map((person) => ({ value: person.id, label: person.name })).sort((a, b) => a.label.localeCompare(b.label, 'en'));
  return [{ value: '', label: 'No owner' }, ...listed, { value: OWNER_TEXT, label: 'Someone else (type the name)' }];
}

/** A field that resets another: a new type drops the target of a non-project dependency; a new target project drops the target milestone. */
export function settle(next: DependencyValues, changed: DependencyField): DependencyValues {
  if (changed === 'type' && next.type !== 'project') return { ...next, targetProjectId: '', targetMilestoneId: '' };
  if (changed === 'targetProjectId') return { ...next, targetMilestoneId: '' };
  if (changed === 'owner' && next.owner !== OWNER_TEXT) return { ...next, ownerText: '' };
  return next;
}

export const readNeedBy = (values: DependencyValues, dates: Dates, stored?: Stored): FieldParse<string | null> =>
  parseDateField(values.needBy, { ...dates, reference: stored?.needBy ?? null }, true);

export function validateDependency(values: DependencyValues, dates: Dates, ownProjectId: string, stored?: Stored): DependencyErrors {
  const errors: DependencyErrors = {};
  if (!(DEPENDENCY_TYPES as readonly string[]).includes(values.type)) errors.type = 'Choose a type.';
  if (values.title.normalize('NFC').trim() === '') errors.title = 'Enter what this project depends on.';
  if (values.type === 'project' && values.targetProjectId === ownProjectId) errors.targetProjectId = 'A project cannot depend on itself.';
  const needBy = readNeedBy(values, dates, stored);
  if (!needBy.ok) errors.needBy = needBy.error;
  if (values.owner === OWNER_TEXT && values.ownerText.trim() === '') errors.ownerText = "Type the owner's name, or choose No owner.";
  if (stored?.status === 'resolved') {
    const resolvedOn = readResolvedAgain(values, dates, stored);
    if (!resolvedOn.ok) errors.resolvedOn = resolvedOn.error;
  }
  return errors;
}

/** The wire values of a valid form. A target is sent for a project dependency only; a restricted or archived target is never re-sent. */
export function bodyOf(values: DependencyValues, dates: Dates, stored?: Stored): DependencyBody {
  const needBy = readNeedBy(values, dates, stored);
  const person = values.owner !== '' && values.owner !== OWNER_TEXT;
  const ownerText = values.ownerText.normalize('NFC').trim();
  const body: DependencyBody = {
    type: values.type as DependencyType,
    title: values.title.normalize('NFC').trim(),
    milestoneId: values.milestoneId === '' ? null : values.milestoneId,
    needBy: needBy.ok ? needBy.value : null,
    ownerId: person ? values.owner : null,
    ownerText: !person && values.owner === OWNER_TEXT && ownerText !== '' ? ownerText : null,
  };
  if (values.targetProjectId !== RESTRICTED && values.targetProjectId !== ARCHIVED) {
    body.target = values.type === 'project' && values.targetProjectId !== '' ? { projectId: values.targetProjectId, milestoneId: values.targetMilestoneId === '' ? null : values.targetMilestoneId } : null;
  }
  return body;
}

/**
 * Only the fields that differ from the stored dependency; empty when nothing changed. `now` (OWN-D126): the dependency as read again after a version
 * conflict. A person and a typed owner name exclude each other, and only a project dependency has a target: when one half was changed here and the
 * other half meanwhile elsewhere, both are sent, or the server would refuse every further Save.
 */
export function changedFields(stored: Stored, values: DependencyValues, dates: Dates, now: Stored = stored): DependencyPatch {
  const next = bodyOf(values, dates, stored);
  const patch: DependencyPatch = {};
  if (next.type !== stored.type) patch.type = next.type;
  if (next.title !== stored.title) patch.title = next.title;
  if (next.milestoneId !== stored.milestoneId) patch.milestoneId = next.milestoneId ?? null;
  if (next.needBy !== stored.needBy) patch.needBy = next.needBy ?? null;
  if (next.ownerId !== stored.ownerId) patch.ownerId = next.ownerId ?? null;
  if (next.ownerText !== (stored.ownerText ?? null)) patch.ownerText = next.ownerText ?? null;
  if ('target' in next) {
    const before = targetOf(stored);
    const after = next.target ?? null;
    const same = before !== 'restricted' && before !== 'archived' && (before === null ? after === null : after !== null && before.projectId === after.projectId && before.milestoneId === (after.milestoneId ?? null));
    if (!same) patch.target = after;
  }
  if ('ownerId' in patch || 'ownerText' in patch) {
    if (next.ownerId !== now.ownerId) patch.ownerId = next.ownerId ?? null;
    if (next.ownerText !== (now.ownerText ?? null)) patch.ownerText = next.ownerText ?? null;
  }
  if ('type' in patch || 'target' in patch) {
    if (next.type !== now.type) patch.type = next.type;
    if (next.type !== 'project' && targetOf(now) !== null) patch.target = null;
  }
  if (stored.status === 'resolved') {
    const resolvedOn = readResolvedAgain(values, dates, stored);
    if (resolvedOn.ok && resolvedOn.value !== (stored.resolvedOn ?? null)) patch.resolvedOn = resolvedOn.value;
  }
  return patch;
}

const FIELD_OF_CODE: Record<string, DependencyField> = {
  'dependency.title_required': 'title',
  'dependency.target_not_found': 'targetProjectId',
  'dependency.target_self': 'targetProjectId',
  'dependency.target_type_mismatch': 'targetProjectId',
  'dependency.milestone_not_in_project': 'milestoneId',
  'dependency.date_invalid': 'needBy',
};

export function dependencyFailure(error: unknown, action: 'save' | 'delete', again: Again = action): EntryFailure<DependencyField> {
  return conflictInDialog(entryFailure<DependencyField>(error, { noun: 'dependency', action, fieldOfCode: FIELD_OF_CODE, fields: ['type', 'title', 'milestoneId', 'needBy', 'ownerText'] }), again);
}

export const RESOLVED_LATER = 'The resolved date cannot be after today.';
export const RESOLVED_MISSING = 'Enter the day it was resolved.';
const notLater = (read: FieldParse<string | null>, today: string): FieldParse<string | null> => (read.ok && read.value !== null && read.value > today ? { ok: false, error: `${RESOLVED_LATER} This reads as ${read.note ?? read.value}.` } : read);

/**
 * The optional date of a resolve: empty leaves it to the server, which uses today. P6 (OWN-D77): the day it was really resolved, so a day typed with
 * no year is the latest one ("11/20" typed in December is last month, not next year) and a day after today is refused.
 */
export function readResolvedOn(text: string, dates: Dates): FieldParse<string | null> {
  return notLater(parseDateField(text, { ...dates, reference: null, past: true }, true), dates.today);
}

/** P6 (OWN-D77): the resolved date on the Edit form of a resolved dependency. What is stored is always accepted; a stored date cannot be emptied. */
export function readResolvedAgain(values: DependencyValues, dates: Dates, stored: Stored): FieldParse<string | null> {
  const before = stored.resolvedOn ?? null;
  const read = parseDateField(values.resolvedOn, { ...dates, reference: before, past: true }, true);
  if (!read.ok || read.value === before) return read;
  return read.value === null ? { ok: false, error: RESOLVED_MISSING } : notLater(read, dates.today);
}

/** Whether the row offers Resolve: a dependency that is not resolved and not superseded. */
export const canResolve = (dependency: Pick<Dependency, 'status'>): boolean => dependency.status === 'open' || dependency.status === 'conflict';

/**
 * OWN-D113: the status menu. Any status may follow any other (DM 21.4), and all four are entered: nothing in the server or the engine sets "Conflict to
 * resolve" by rule, so it is a choice like the rest. Choosing Resolved opens the Resolve dialog, which asks for the day.
 */
export const DEPENDENCY_STATUS = (['open', 'resolved', 'conflict', 'superseded'] as const).map((value) => ({ value, label: labelOf('dependency.status', value) }));

/** OWN-D113: said after the write when a dependency that leaves Resolved loses its resolved date; null when there was none to lose. */
export function dateRemovedText(dependency: Pick<Dependency, 'title' | 'status' | 'resolvedOn'>, next: Dependency['status']): string | null {
  if (dependency.status !== 'resolved' || next === 'resolved' || dependency.resolvedOn === null) return null;
  return `Dependency "${dependency.title}" is now ${labelOf('dependency.status', next)}. Its resolved date, ${formatDate(dependency.resolvedOn)}, is removed.`;
}
