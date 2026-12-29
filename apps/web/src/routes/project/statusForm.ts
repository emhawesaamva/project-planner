// OWN-D112: a status chosen from a menu (the Projects screen and Home) or from the project page's dialog (OWN-D115). Pure logic only (no React, no I/O): the statuses on offer (the engine's
// transition table, never a copy), the form of a closing status, the body of the one `projects.update` and the words of a refusal. What each
// status means and what it would do is said by `statusInfo.ts` (OWN-D84, wording approved by the owner). The API's rules (entities/projects.ts):
// complete, deferred and cancelled each need `closure.date`; a reopen removes the closure; only a completed project is refused a date before its
// start; a date after today is a warning, not a refusal.
import { isClosedLifecycle, transitionAllowed } from '@pp/engine/internal';
import { ApiError } from '../../api/errors.ts';
import { formatDate } from '../../dates.ts';
import { entryFailure } from '../../components/entry/failure.ts';
import type { EntryFailure } from '../../components/entry/failure.ts';
import { dateFieldText, parseDateField } from '../../components/entry/fieldParse.ts';
import type { FieldParse } from '../../components/entry/fieldParse.ts';
import type { DateContext } from '../../components/entry/dateInput.ts';
import type { PreviewOp } from '../../components/entry/preview.ts';
import type { StatusPatch } from './statusWrites.ts';
import type { ProjectDoc } from './project.ts';
import { STATUSES, statusName } from './statusInfo.ts';
import type { Status } from './statusInfo.ts';

type Project = Pick<ProjectDoc, 'id' | 'version' | 'lifecycle' | 'startDate' | 'closure'>;
export type Dates = Pick<DateContext, 'today' | 'fiscalYearStartMonth'>;

/** The current status and every status the rules allow from it, in the order of the enum. */
export const statusOptions = (from: Status): { value: Status; label: string }[] => STATUSES.filter((to) => transitionAllowed(from, to)).map((value) => ({ value, label: statusName(value) }));

/** The title of the dialog and its button. A cancellation is not "Cancel project" on the button: the one beside it, which sends nothing, reads "Cancel". */
export function statusWords(from: Status, to: Status): { title: string; save: string } {
  const same = (text: string) => ({ title: text, save: text });
  switch (to) {
    case 'complete': return same('Complete project');
    case 'deferred': return same('Defer project');
    case 'cancelled': return { title: 'Cancel project', save: 'Mark as cancelled' };
    default:
      if (isClosedLifecycle(from)) return same(to === 'active' ? 'Reopen project' : `Reopen as ${to}`);
      return same(to === 'paused' ? 'Pause project' : from === 'paused' ? 'Resume project' : 'Activate project');
  }
}

// ---- the closure ---------------------------------------------------------------------------------------------------------

export interface CloseValues extends Record<string, string> { date: string; outcome: string }
export type CloseField = keyof CloseValues & string;
export const OUTCOME_MAX = 20_000; // `Md` of the schema; asserted in `statusForm.test.ts`
export const NO_TODAY = 'The date of today has not loaded yet. Try again in a moment.';
export const dateLabel = (to: Status): string => (to === 'complete' ? 'Finished on' : to === 'deferred' ? 'Deferred on' : 'Cancelled on');

/** What the form opens with. The date is today's until it is changed; a deferred project that is cancelled keeps its note on offer (the write replaces the closure). */
export const closeValues = (project: Pick<Project, 'closure'>, today: string): CloseValues => ({ date: dateFieldText(today || null), outcome: project.closure?.outcome ?? '' });

/** Something that has happened: a day typed without a year is the latest one that is not after today. */
export const readCloseDate = (text: string, dates: Dates): FieldParse<string | null> => parseDateField(text, { ...dates, reference: null, past: true }, false);

/** The day that is sent; null while the text is not a date or today is not known. */
export function closeDate(text: string, dates: Dates): string | null {
  if (dates.today === '') return null;
  const read = readCloseDate(text, dates);
  return read.ok ? read.value : null;
}

export function validateClose(values: CloseValues, project: Pick<Project, 'startDate'>, to: Status, dates: Dates): Partial<Record<CloseField, string>> {
  const errors: Partial<Record<CloseField, string>> = {};
  const read = readCloseDate(values.date, dates);
  if (dates.today === '') errors.date = NO_TODAY;
  else if (!read.ok) errors.date = read.error;
  // `project.closure_before_start`, a rule of `complete` only: a project may be cancelled or deferred before it starts
  else if (to === 'complete' && read.value !== null && project.startDate !== null && read.value < project.startDate) errors.date = `The project starts on ${formatDate(project.startDate)}. It cannot be finished on ${formatDate(read.value)}, before that day.`;
  if ([...values.outcome].length > OUTCOME_MAX) errors.outcome = `The outcome can be at most ${OUTCOME_MAX} characters.`;
  return errors;
}

/** The body of the write. `values` null: a status that needs nothing more. */
export function statusPatch(to: Status, values: CloseValues | null, dates: Dates): StatusPatch {
  const date = values === null ? null : closeDate(values.date, dates);
  if (values === null || date === null || !isClosedLifecycle(to)) return { lifecycle: to };
  const outcome = values.outcome.trimEnd();
  return { lifecycle: to, closure: { date, ...(outcome.trim() === '' ? {} : { outcome }) } };
}

/** The dry run of the same write. The outcome is left out: it changes nothing in the plan, so typing it asks nothing. */
export function statusPreview(project: Pick<Project, 'id' | 'version' | 'lifecycle'>, to: Status, date: string | null): PreviewOp[] | null {
  const closing = isClosedLifecycle(to);
  if (to === project.lifecycle || !transitionAllowed(project.lifecycle, to) || (closing && date === null)) return null;
  return [{ op: 'update', entity: 'projects', id: project.id, expectedVersion: project.version, data: { lifecycle: to, ...(closing ? { closure: { date } } : {}) } }];
}

/** UI-343: what an edit of the closure changes: only the members that differ; an emptied note is sent as null. */
export function closurePatch(project: Pick<Project, 'closure'>, values: CloseValues, dates: Dates): StatusPatch {
  const date = closeDate(values.date, dates);
  const outcome = values.outcome.trimEnd();
  const stored = project.closure;
  const closure = {
    ...(date !== null && date !== stored?.date ? { date } : {}),
    ...(outcome !== (stored?.outcome ?? '').trimEnd() ? { outcome: outcome.trim() === '' ? null : outcome } : {}),
  };
  return Object.keys(closure).length === 0 ? {} : { closure };
}

// ---- a refusal -----------------------------------------------------------------------------------------------------------

export const CONFLICT_KEPT = 'Someone changed this project since you opened this. What you entered is kept. Check it against the latest version, then save again.';

export function statusFailure(error: unknown, from: Status, to: Status): EntryFailure<CloseField> {
  if (error instanceof ApiError && error.code === 'lifecycle_transition_invalid') {
    const now = typeof error.problem?.from === 'string' ? error.problem.from : from;
    return { message: `A project that is ${statusName(now)} cannot become ${statusName(to)}. Nothing was saved. Close this and open the status again to see what it can become.`, fields: {}, conflict: true, current: null };
  }
  const failure = entryFailure<CloseField>(error, { noun: 'project', action: 'save', fieldOfCode: { 'project.closure_before_start': 'date', 'project.closure_date_required': 'date', 'value.too_long': 'outcome' }, fields: ['outcome'] });
  return failure.conflict ? { ...failure, message: CONFLICT_KEPT } : failure;
}
