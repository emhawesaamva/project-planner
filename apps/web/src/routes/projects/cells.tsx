// OWN-D112 (UI-300 Entry): the cells of the Projects table that are edited in place, and the status menu of a card or a row. The rules of each field, its
// request and its words are the project page's own (`projectFields.ts`); this file joins them to the table. A new start date tells what goes with it and
// may leave it where it is (OWN-D76), as on the project page.
import { useState } from 'react';
import type { ReactNode } from 'react';
import { InlineEdit, StatusMenu } from '../../components/entry/index.ts';
import type { PreviewAnswer } from '../../components/entry/index.ts';
import { patchProject, updateProject } from '../project/entryWrites.ts';
import { currentFieldText, fieldSpec, projectFailure, projectPreview } from '../project/projectFields.ts';
import type { FieldContext, ProjectField, ProjectValues } from '../project/projectFields.ts';
import { NOT_CHECKED, NOT_CHECKED_EVENT, carriedText, carryLabel, carryNotice } from '../project/startCarry.ts';
import { statusOptions } from '../project/statusForm.ts';
import type { Status } from '../project/statusInfo.ts';
import { workIsOver } from '../workIsOver.ts';
import type { ColumnKey, ProjectRow } from './projects.ts';

/** What the page gives a reader who may write; absent for everyone else, whose screen is as it was. */
export interface RowActions {
  context: FieldContext;
  onStatus: (row: ProjectRow, to: Status) => void;
  onClosure: (row: ProjectRow, opener: HTMLElement) => void;
  /** Only for the owner (UI-305), and not on Home. */
  onDelete: ((row: ProjectRow, opener: HTMLElement) => void) | null;
}

export function RowStatus({ row, actions, testId, inCell = false, children }: { row: ProjectRow; actions: RowActions; testId: string; inCell?: boolean; children: ReactNode }) {
  const status = row.lifecycle as Status;
  return <StatusMenu<Status> label={`Status of project ${row.title}`} value={status} options={statusOptions(status)} onChange={(to) => actions.onStatus(row, to)} testId={testId} inCell={inCell}>{children}</StatusMenu>;
}

/** The field each editable column writes. End date: an event only (a work project's is calculated). */
const FIELD: Partial<Record<ColumnKey, ProjectField>> = { title: 'title', group: 'groupId', goals: 'goalIds', health: 'health', start: 'startDate', end: 'finishDate', scope: 'sizeDays', remaining: 'remainingDays', refs: 'epic', tags: 'tags' };

/** OWN-D50: while a task has days the size and the remaining days come from the tasks. */
export const fromTasks = (row: Pick<ProjectRow, 'type' | 'schedule'>): boolean => row.type === 'work' && row.schedule?.sizeSource === 'tasks';

export function editableField(key: ColumnKey, row: Pick<ProjectRow, 'type' | 'schedule' | 'lifecycle'>): ProjectField | null {
  const field = FIELD[key] ?? null;
  if (field === 'finishDate' && row.type !== 'event') return null;
  if ((field === 'sizeDays' || field === 'remainingDays') && (row.type === 'event' || fromTasks(row))) return null;
  if (field === 'remainingDays' && workIsOver(row)) return null; // OWN-D178: a completed project shows none, so there is nothing to enter
  return field;
}

/** The members no cell edits are not in the row; they are never shown or sent from here. */
export const valuesOf = (row: ProjectRow): ProjectValues => ({
  id: row.id, version: row.version, type: row.type, title: row.title, startDate: row.startDate, finishDate: row.finishDate, sizeDays: row.sizeDays, remainingDays: row.remainingDays, epic: row.epic,
  goalIds: row.goalIds, groupId: row.groupId, health: row.health as ProjectValues['health'], tags: row.tags, summary: null, healthNote: null, brief: null,
});

const NO_ITEMS = { milestones: [], waits: [] }; // the row does not hold them: the notice then gives the dates without the names

export function EditCell({ column, field, row, context, groupKey, children }: { column: ColumnKey; field: ProjectField; row: ProjectRow; context: FieldContext; groupKey: string | undefined; children: ReactNode }) {
  const project = valuesOf(row);
  const spec = fieldSpec(field, project, context);
  const carries = field === 'startDate' && row.startDate !== null;
  const patchOf = (value: unknown, carry: boolean) => (carry ? spec.patch(value) : { ...spec.patch(value), carry: false });
  const saveStart = async (value: unknown, carry: boolean) => {
    const written = await patchProject(row, patchOf(value, carry));
    const said = carriedText(written.sideEffects, project, value as string | null, carry);
    return { ...written, said: `${row.title}: ${said}`, toastId: 'toast-startdate' };
  };
  return (
    <InlineEdit<unknown>
      name={`${groupKey ?? ''}/${row.id}/${field}`}
      label={`${spec.label} of ${row.title}`}
      testId={`projects-edit-${row.key}-${column}`}
      display={children}
      affordance={field === 'title' ? 'button' : 'value'}
      inCell
      initial={spec.initial}
      editor={spec.editor}
      {...(spec.holds ? { holds: spec.holds } : {})}
      options={spec.options}
      width="wide"
      parse={spec.parse}
      same={spec.same}
      save={(value, carry) => (field === 'startDate' ? saveStart(value, carry) : updateProject(row, spec.patch(value)))}
      failure={(error) => projectFailure(error, field)}
      currentText={(current) => currentFieldText(spec, current)}
      keepMine // S03-5
      pendingText={(value) => (field === 'title' ? null : spec.text({ ...project, [field]: value }))}
      {...(spec.calendar ? { calendar: { today: context.today } } : {})}
      {...(spec.preview ? { preview: { projectId: row.id, operations: (value: unknown, carry: boolean) => projectPreview(row, patchOf(value, carry)) } } : {})}
      {...(carries ? {
        choice: {
          name: 'carry',
          label: carryLabel(project),
          notice: (answer: PreviewAnswer, value: unknown, carry: boolean) => (answer.state === 'ready' ? carryNotice(answer.data, project, value as string | null, NO_ITEMS, carry) : answer.state === 'failed' && carry ? (project.type === 'event' ? NOT_CHECKED_EVENT : NOT_CHECKED) : ''),
        },
      } : {})}
    />
  );
}

/** The rows chosen for a bulk edit, by id. Only rows on screen count: one a filter hides is not changed, and is chosen again when it is back. */
export function useSelection(rows: readonly ProjectRow[]) {
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  const chosen = rows.filter((row) => ids.has(row.id));
  const all = rows.length > 0 && chosen.length === rows.length;
  return {
    chosen,
    all,
    has: (id: string) => ids.has(id),
    toggle: (id: string) => setIds((now) => { const next = new Set(now); if (!next.delete(id)) next.add(id); return next; }),
    toggleAll: () => setIds(all ? new Set() : new Set(rows.map((row) => row.id))),
    clear: () => setIds(new Set()),
  };
}
export type Selection = ReturnType<typeof useSelection>;
