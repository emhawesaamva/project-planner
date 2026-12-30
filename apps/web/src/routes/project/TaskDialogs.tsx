// R2-PAGE step 4: the Add / Edit dialog and the Delete confirmation of a plan task, after the Waits form (OWN-D26).
import { Dialog } from '../../components/index.ts';
import { CutLine, EntryConfirm, EntryForm, useEntryWrite } from '../../components/entry/index.ts';
import type { FormField } from '../../components/entry/index.ts';
import { createTask, deleteTask, updateTask } from './entryWrites.ts';
import type { AddExtras } from './entryWrites.ts';
import { EMPTY_TASK, FINISH_HINT, FINISH_OFF_HINT, JIRA_HINT, bodyOf, canFinish, changedFields, milestoneOptions, readDays, readFinish, taskCut, taskFailure, taskPreview, validateTask, valuesOf } from './taskForm.ts';
import type { TaskValues } from './taskForm.ts';
import type { Milestone, Task, UnitContext } from './project.ts';

export type TaskDialogState = { kind: 'add' } | { kind: 'edit'; task: Task } | { kind: 'delete'; task: Task };

interface Props {
  state: TaskDialogState | null;
  projectId: string;
  /** The section's rows as the page holds them now: a save after a version conflict names the version read then (OWN-D126). */
  rows: readonly Task[];
  milestones: readonly Milestone[];
  units: UnitContext;
  dates: { today: string; fiscalYearStartMonth: number };
  onClose: () => void;
  /** R3-NAV: quick add. */
  quick?: AddExtras;
}

export function TaskDialogs({ state, projectId, rows, milestones, units, dates, onClose, quick }: Props) {
  const write = useEntryWrite(taskFailure, onClose);
  const form = state !== null && state.kind !== 'delete' ? state : null;
  const removal = state !== null && state.kind === 'delete' ? state.task : null;
  const stored = form?.kind === 'edit' ? form.task : null;
  const finishable = stored !== null && canFinish(stored);
  const fields: FormField<TaskValues>[] = [
    { name: 'name', label: 'Name' },
    { name: 'days', label: 'Days', optional: true, hint: units.units === 'hours' ? 'Hours of work, such as 16 or 16h; 2d for days. Empty counts 0 days.' : 'Days of work, such as 2, 1.5 or 16h. Empty counts 0 days.' },
    { name: 'milestoneId', label: 'Milestone', kind: 'select', options: milestoneOptions(milestones), optional: true },
    { name: 'actualFinish', label: 'Finish date', kind: 'date', optional: true, disabled: !finishable, hint: finishable ? FINISH_HINT : FINISH_OFF_HINT, hidden: () => stored === null }, // OWN-D86
    { name: 'externalRefs', label: 'Jira keys', optional: true, hint: JIRA_HINT }, // OWN-D130
    { name: 'description', label: 'Description', kind: 'textarea', optional: true },
  ];
  return (
    <>
      <Dialog open={form !== null} title={form?.kind === 'edit' ? 'Edit task' : 'Add task'} testId="dialog-task-form" onClose={write.close}>
        {form ? (
          <EntryForm<TaskValues>
            key={form.kind === 'edit' ? form.task.id : 'add'}
            testId="project-taskform"
            today={dates.today}
            fields={fields}
            initial={form.kind === 'edit' ? valuesOf(form.task, units) : EMPTY_TASK}
            validate={(values) => validateTask(values, units, stored ? { stored, dates } : undefined)}
            read={(field, values) => {
              if (field === 'actualFinish') return stored ? readFinish(values, dates, stored) : null;
              if (field !== 'days' || !/h(ours?)?\s*$/i.test(values.days.trim())) return null;
              const days = readDays(values.days, units); // hours are read back as the days that are sent
              return days.ok && days.value !== null ? { ok: true, value: days.value, note: `${days.value} days` } : null;
            }}
            preview={{
              projectId,
              operations: (values) => (form.kind === 'add'
                ? taskPreview({ kind: 'add', projectId, body: bodyOf(values, units) })
                : taskPreview({ kind: 'edit', task: write.latest(form.task, rows), patch: changedFields(form.task, values, units, dates, write.latest(form.task, rows)) })),
            }}
            pending={write.pending}
            failure={write.failure}
            onCancel={write.close}
            onSubmit={(values) => {
              const body = bodyOf(values, units);
              if (form.kind === 'add') {
                void write.run('save', async () => { const made = await createTask(projectId, body); return quick ? { ...made, open: quick.added(made.id) } : made; }, `Task "${body.name}" added.`, 'toast-task');
                return;
              }
              const patch = changedFields(form.task, values, units, dates, write.latest(form.task, rows));
              if (Object.keys(patch).length === 0) { write.close(); return; }
              void write.run('save', () => updateTask(write.latest(form.task, rows), patch), `Task "${body.name}" saved.`, 'toast-task');
            }}
          >
            {(values) => (form.kind === 'add' ? quick?.extra : <CutLine text={taskCut(form.task, values, write.latest(form.task, rows))} testId="project-taskform-cut" />)}
          </EntryForm>
        ) : null}
      </Dialog>
      <Dialog open={removal !== null} title="Delete task" testId="dialog-task-delete" onClose={write.close}>
        {removal ? (
          <EntryConfirm
            testId="project-taskform-delete"
            confirmLabel="Delete task"
            pending={write.pending}
            failure={write.failure}
            preview={{ projectId, operations: taskPreview({ kind: 'delete', task: write.latest(removal, rows) }) }}
            onCancel={write.close}
            onConfirm={() => void write.run('delete', () => deleteTask(write.latest(removal, rows)), `Task "${removal.name}" deleted.`, 'toast-task')}
          >
            <p>Delete the task <strong>{removal.name}</strong>?{removal.effortDays !== null ? ' Its days leave the Scope.' : ''}</p>
          </EntryConfirm>
        ) : null}
      </Dialog>
    </>
  );
}
