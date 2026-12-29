// BR-VALIDATE section 15.1 and 15.2 for milestones (kinds milestone and deadline; Y10, Y11) and tasks (Y8):
// the rules over one document and what the service looked up for it. Pure: no I/O, no clock; callers pass `today`.
// The multi-document facts (the sibling numbers, the project's kind, the milestone a task points at) arrive as inputs.
import { isRealDay } from './dates-check.ts';
import type { Issue } from './validate.ts';
import type { IssueCode } from './codes.ts';
import { waitSpan } from './waits.ts';

const issue = (severity: 'error' | 'warning', code: IssueCode, entity: string, id: string | null, message: string, path: string, params?: Issue['params']): Issue => ({
  code, severity, message, entity, entityId: id, path, ...(params ? { params } : {}),
});

const decimals = (value: number): number => {
  const match = /^-?\d+(?:\.(\d+))?(?:e([+-]\d+))?$/i.exec(String(value));
  return match ? Math.max(0, (match[1]?.length ?? 0) - (match[2] === undefined ? 0 : Number(match[2]))) : 0;
};

// ---- milestones (DM-300..304, BR-VALIDATE-3, -3a, -4) -----------------------------------------------------------

export interface MilestoneLike {
  id: string;
  kind: string;
  number: number | null;
  name: string;
  date: string | null;
  deadlineType: string | null;
  status: string;
}

export interface MilestoneExtras {
  today: string;
  /** The `kind` of the milestone's project: an event needs a date on every milestone and deadline (DM-300). */
  projectKind: string;
  /** The numbers the project's other milestones hold (after the change); a repeat is `milestone.number_duplicate`. */
  siblingNumbers: ReadonlySet<number>;
  /**
   * An update: the project's `nextMilestoneNumber` after the change; a number that is not below it is `milestone.number_immutable` (OWN-D85: a number may
   * change; the server keeps the project's milestones at 1 to N and the counter at N + 1). Absent on a create.
   */
  before?: { nextMilestoneNumber: number };
}

/** The hard errors and warnings of one milestone or deadline. */
export function validateMilestone(m: MilestoneLike, extras: MilestoneExtras): Issue[] {
  const out: Issue[] = [];
  const error = (code: IssueCode, message: string, path: string, params?: Issue['params']): void => void out.push(issue('error', code, 'milestones', m.id, message, path, params));
  const warn = (code: IssueCode, message: string, path: string, params?: Issue['params']): void => void out.push(issue('warning', code, 'milestones', m.id, message, path, params));
  const isMilestone = m.kind === 'milestone';

  if (m.name.trim() === '') error('milestone.name_required', 'Milestone name is required.', '/name');
  if (m.date === null) {
    if (m.kind === 'deadline' || (isMilestone && extras.projectKind === 'event')) error('milestone.date_required', 'This milestone needs a date.', '/date');
  } else if (!isRealDay(m.date)) error('milestone.date_invalid', 'Milestone date is not a real day.', '/date');
  if (isMilestone) {
    if (m.number === null) error('milestone.number_required', 'Milestone number is missing.', '/number');
    else if (extras.siblingNumbers.has(m.number)) error('milestone.number_duplicate', 'Milestone number used twice.', '/number', { number: m.number });
  } else if (m.number !== null) error('milestone.key_date_number_forbidden', 'A deadline has no number.', '/number');
  if (extras.before && m.number !== null && m.number >= extras.before.nextMilestoneNumber) error('milestone.number_immutable', 'A milestone number is below the project counter.', '/number');
  if (m.deadlineType !== null && m.kind !== 'deadline') error('milestone.deadline_type_on_non_deadline', 'Only a deadline has a deadline type.', '/deadlineType');

  if (m.kind === 'deadline' && m.deadlineType === null) warn('milestone.deadline_type_missing', 'The deadline has no type.', '/deadlineType');
  return out;
}

/** `milestone.delete_referenced` (§15.1): one issue per deleted milestone that something still references. */
export function deleteReferencedIssue(id: string, taskCount: number, dependencyCount: number): Issue {
  return issue('error', 'milestone.delete_referenced', 'milestones', id, 'Milestone is still referenced.', '', { taskCount, dependencyCount });
}

// ---- tasks (DM-330..332) ----------------------------------------------------------------------------------------

export interface TaskLike {
  id: string;
  projectId: string;
  name: string;
  effortDays: number | null;
  milestoneId: string | null;
  status: string;
  actualFinish: string | null;
}

export interface TaskExtras {
  today: string;
  /** The project's `kind`; a task on an event is `task.on_event_project` (DM-330). */
  projectKind: string;
  /** The milestone `milestoneId` names, or null when it does not exist (or is deleted by this change set). */
  milestone: { projectId: string; kind: string } | null;
  /** The names of the project's other tasks, as `taskNameKey` spells them. */
  siblingNames: ReadonlySet<string>;
}

/** BR-VALIDATE `task.name_duplicate`: trimmed, case-insensitive. */
export const taskNameKey = (name: string): string => name.normalize('NFC').trim().toLowerCase();

/** The hard errors and warnings of one task. */
export function validateTask(t: TaskLike, extras: TaskExtras): Issue[] {
  const out: Issue[] = [];
  const error = (code: IssueCode, message: string, path: string, params?: Issue['params']): void => void out.push(issue('error', code, 'tasks', t.id, message, path, params));
  const warn = (code: IssueCode, message: string, path: string, params?: Issue['params']): void => void out.push(issue('warning', code, 'tasks', t.id, message, path, params));

  if (t.name.trim() === '') error('task.name_required', 'Task name is required.', '/name');
  if (t.effortDays !== null && (!Number.isFinite(t.effortDays) || t.effortDays < 0 || t.effortDays > 1000)) {
    error('task.effort_invalid', 'Task days must be a number from 0 to 1000.', '/effortDays');
  } else if (t.effortDays !== null && decimals(t.effortDays) > 3) {
    error('value.precision_exceeded', 'Task days have at most 3 decimals.', '/effortDays'); // BR-GEN-4: refused, never rounded
  }
  if (extras.projectKind === 'event') error('task.on_event_project', 'An event has no tasks.', '/projectId');
  if (t.milestoneId !== null) {
    if (extras.milestone === null) error('task.milestone_missing', 'Milestone not found.', '/milestoneId');
    else if (extras.milestone.projectId !== t.projectId) error('task.milestone_wrong_project', 'Milestone belongs to another project.', '/milestoneId');
    else if (extras.milestone.kind !== 'milestone') error('milestone.key_date_not_referenceable', 'A deadline cannot be referenced.', '/milestoneId');
  }
  if (t.actualFinish !== null) {
    if (t.status !== 'done') error('task.actual_finish_requires_done', 'Actual finish needs status done.', '/actualFinish');
    if (isRealDay(t.actualFinish) && isRealDay(extras.today) && t.actualFinish > extras.today) error('task.actual_finish_future', 'Actual finish is in the future.', '/actualFinish');
  }

  if (t.effortDays === null) warn('task.unsized', 'The task has no days; it counts 0 days.', '/effortDays');
  if (extras.siblingNames.has(taskNameKey(t.name))) warn('task.name_duplicate', 'Two tasks of this project share a name.', '/name', { name: t.name });
  return out;
}

// ---- waits (OWN-D25) ------------------------------------------------------------------------------------------------

export interface WaitLike { id: string; projectId: string; name: string; startDate: string; days: number }
export interface WaitExtras { /** The project's `kind`; a wait on an event is `wait.on_event_project`. */ projectKind: string }

/** The hard errors of one wait. The end date is calculated, so only the entered values are checked: the name, a real start date, a whole number of days from 1 to 1305, and that the last day stays inside the plan-date range. */
export function validateWait(w: WaitLike, extras: WaitExtras): Issue[] {
  const out: Issue[] = [];
  const error = (code: IssueCode, message: string, path: string, params?: Issue['params']): void => void out.push(issue('error', code, 'waits', w.id, message, path, params));
  if (w.name.trim() === '') error('wait.name_required', 'Wait name is required.', '/name');
  if (!Number.isInteger(w.days) || w.days < 1 || w.days > 1305) error('wait.days_invalid', 'Wait days must be a whole number from 1 to 1305.', '/days');
  if (!isRealDay(w.startDate)) error('wait.date_invalid', 'The start date is not a real day.', '/startDate');
  else if (Number.isInteger(w.days) && w.days >= 1) {
    const span = waitSpan(w.startDate, w.days);
    if (span === null || !isRealDay(span.endDate)) error('wait.end_out_of_range', 'The wait would end after 2099-12-31.', '/days');
  }
  if (extras.projectKind === 'event') error('wait.on_event_project', 'An event has no waits.', '/projectId');
  return out;
}
