// OWN-D125: the action menu of a milestone diamond and a deadline flag, and the two small forms it opens. Pure logic only (no React, no I/O).
// The rules, the date grammar and the words are the project page's own (`milestoneForm.ts`).
import { canUnpin, changedFields, readDate, validateMilestone } from '../project/milestoneForm.ts';
import type { MilestoneErrors, MilestoneRules, MilestoneValues } from '../project/milestoneForm.ts';
import type { MilestoneBody } from '../project/entryWrites.ts';
import type { Roadmap } from './gantt.ts';

export interface MarkRef { kind: 'milestone' | 'deadline'; id: string }

/** The record behind a mark, as the forms and the writes need it. `plan.roadmap` carries no "Done when": it is null here and is never sent. */
export interface Mark extends MarkRef {
  version: number;
  name: string;
  date: string | null;
  status: 'upcoming' | 'done';
  /** The number of a milestone; null for a deadline. */
  number: number | null;
  /** The day a milestone with no entered date is drawn at. */
  plannedDate: string | null;
  deadlineType: 'hard' | 'soft' | null;
  doneWhen: null;
  projectId: string;
  projectKey: string;
  event: boolean;
}

/** The mark as the chart holds it now, or null when it is no longer there. */
export function findMark(data: Pick<Roadmap, 'rows'>, ref: MarkRef): Mark | null {
  for (const row of data.rows) {
    if (row.type !== 'project') continue;
    const { project } = row;
    const own = { ...ref, doneWhen: null, projectId: project.projectId, projectKey: project.key, event: project.type === 'event' } as const;
    if (ref.kind === 'milestone') {
      const m = project.milestones.find((one) => one.id === ref.id);
      if (m) return { ...own, version: m.version, name: m.name, date: m.date, status: m.status === 'done' ? 'done' : 'upcoming', number: m.number, plannedDate: m.plannedDate, deadlineType: null };
    } else {
      const d = project.deadlines.find((one) => one.id === ref.id);
      if (d) return { ...own, version: d.version, name: d.name, date: d.date, status: d.status, number: null, plannedDate: null, deadlineType: d.type };
    }
  }
  return null;
}

export type MarkAction = 'open' | 'edit' | 'done' | 'upcoming';
export interface MarkItem { action: MarkAction; label: string }

/** Open is first and for every role; the write items are for the owner and a planner. A deadline's status is not set here. */
export function markItems(mark: Pick<Mark, 'kind' | 'status'>, canWrite: boolean): MarkItem[] {
  const items: MarkItem[] = [{ action: 'open', label: 'Open' }];
  if (!canWrite) return items;
  if (mark.kind === 'deadline') return [...items, { action: 'edit', label: 'Edit deadline…' }];
  return [...items, { action: 'edit', label: 'Edit date…' }, mark.status === 'done' ? { action: 'upcoming', label: 'Mark upcoming' } : { action: 'done', label: 'Mark done' }];
}

export const rulesOf = (mark: Mark, dates: MilestoneRules['dates']): MilestoneRules => ({ kind: mark.kind, event: mark.event, dates, count: 0, stored: { ...mark, number: mark.number ?? undefined } });

/** A milestone's form has the date alone, so only the date is judged: its number and name are not on it. */
export function validateMark(values: MilestoneValues, rules: MilestoneRules): MilestoneErrors {
  const errors = validateMilestone(values, rules);
  if (rules.kind === 'deadline') return errors;
  return errors.date === undefined ? {} : { date: errors.date };
}

/** What the save sends: the changed date of a milestone; the changed name, date and type of a deadline. Empty when nothing changed. */
export function markPatch(mark: Mark, values: MilestoneValues, rules: MilestoneRules): Partial<MilestoneBody> {
  if (mark.kind === 'deadline') return changedFields(mark as Parameters<typeof changedFields>[0], values, rules);
  const date = readDate(values, rules);
  return date.ok && date.value !== mark.date ? { date: date.value } : {};
}

export const markCanUnpin = (mark: Mark): boolean => canUnpin(mark, mark.event);
