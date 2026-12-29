// R2-PAGE step 5: the Add person and Edit person (OWN-D82) dialogs and the Remove confirmation of the Assignments section, after the Waits form (OWN-D26).
// No dates (OWN-D128) and no capacity (OWN-D54): a person, an allocation % and a role. R4-HANDOVER (OWN-D156): the Hand over dialog opens from here too.
import { useId } from 'react';
import { Dialog } from '../../components/index.ts';
import { EntryConfirm, EntryForm, listLoad, useEntryWrite } from '../../components/entry/index.ts';
import type { FormField, PreviewData } from '../../components/entry/index.ts';
import { usePeopleOptions } from '../../api/queries.ts';
import { createAssignment, deleteAssignment, updateAssignment } from './entryWrites.ts';
import { EMPTY_ASSIGNMENT, assignmentFailure, assignmentPreview, bodyOf, changedFields, editFailure, parseAllocation, personOptions, removeFailure, validateAssignment, valuesOf } from './assignmentForm.ts';
import type { AssignmentValues } from './assignmentForm.ts';
import { HandoverDialog } from '../handover/HandoverDialog.tsx';
import type { Assignment, Dependency } from './project.ts';

export type PeopleDialogState = { kind: 'add' } | { kind: 'edit'; assignment: Assignment; name: string } | { kind: 'delete'; assignment: Assignment; name: string }
  /** R4-HANDOVER (OWN-D156): this person's work on the project goes to another person. */
  | { kind: 'handover'; assignment: Assignment; name: string };

interface Props {
  state: PeopleDialogState | null;
  projectId: string;
  assignments: readonly Assignment[];
  onClose: () => void;
  /** OWN-D142: more sentences of the server's answer for the preview line, said before the End dates (the Roadmap adds the load). */
  say?: (data: PreviewData) => string[];
  /** R4-HANDOVER (OWN-D156): the project's dependencies, for the ones a person owns. Without them no hand-over is offered. */
  dependencies?: readonly Dependency[];
  /** R4-HANDOVER (OWN-D156): the rows offer Hand over… (not on a closed project), so the Edit dialog may point to it. */
  canHandOver: boolean;
}

export function PeopleDialogs({ state, projectId, assignments, onClose, say, dependencies, canHandOver }: Props) {
  const write = useEntryWrite(state?.kind === 'edit' ? editFailure : state?.kind === 'delete' ? removeFailure : assignmentFailure, onClose);
  const people = usePeopleOptions();
  const personLine = useId();
  const more = say ? { say } : {};
  const options = personOptions(people.data ?? [], assignments);
  const edit = state !== null && state.kind === 'edit' ? state : null;
  const removal = state !== null && state.kind === 'delete' ? state : null;
  const fields: FormField<AssignmentValues>[] = [
    { name: 'personId', label: 'Person', kind: 'select', list: listLoad(people, 'people'), options: [{ value: '', label: options.length === 0 ? 'No one left to add' : 'Choose…' }, ...options] },
    { name: 'allocation', label: 'Allocation %', optional: true, hint: "A percentage of this person's available time, such as 20 or 20%. Empty is no allocation." },
    { name: 'role', label: 'Role', optional: true },
  ];
  // OWN-D171: of all people: one who was added by a save whose answer was lost is on offer no more
  const nameOf = (id: string): string => people.data?.find((person) => person.id === id)?.name ?? 'Person';
  return (
    <>
      <Dialog open={state !== null && state.kind === 'add'} title="Add person" testId="dialog-assignment-form" onClose={write.close}>
        {state !== null && state.kind === 'add' ? (
          <EntryForm<AssignmentValues>
            testId="project-assignmentform"
            fields={fields}
            initial={EMPTY_ASSIGNMENT}
            validate={validateAssignment}
            read={(field, values) => (field === 'allocation' ? parseAllocation(values.allocation) : null)}
            preview={{ projectId, ...more, operations: (values) => assignmentPreview({ kind: 'add', projectId, body: bodyOf(values) }) }}
            pending={write.pending}
            failure={write.failure}
            onCancel={write.close}
            onSubmit={(values) => void write.run('save', () => createAssignment(projectId, bodyOf(values)), `${nameOf(values.personId)} added to the project.`, 'toast-assignment')}
          />
        ) : null}
      </Dialog>
      <Dialog open={edit !== null} title="Edit person on project" testId="dialog-assignment-edit" describedBy={personLine} onClose={write.close}>
        {edit ? (
          <>
            <p id={personLine} data-testid="project-assignmentform-edit-person"><strong>{edit.name}</strong><br /><span className="muted">{canHandOver ? 'To put someone else in this person\'s place, use Hand over… on their row.' : 'To put someone else on the project, remove this person and add the other.'}</span></p>
            <EntryForm<AssignmentValues>
              key={edit.assignment.id}
              testId="project-assignmentform-edit"
              fields={fields.filter((field) => field.name !== 'personId')}
              initial={valuesOf(edit.assignment)}
              validate={validateAssignment}
              read={(field, values) => (field === 'allocation' ? parseAllocation(values.allocation) : null)}
              preview={{
                projectId,
                ...more,
                operations: (values) => {
                  const { allocationPercent } = changedFields(edit.assignment, values);
                  return allocationPercent === undefined ? null : assignmentPreview({ kind: 'allocation', assignment: write.latest(edit.assignment, assignments), allocationPercent });
                },
              }}
              pending={write.pending}
              failure={write.failure}
              onCancel={write.close}
              onSubmit={(values) => {
                const patch = changedFields(edit.assignment, values);
                if (Object.keys(patch).length === 0) { write.close(); return; }
                void write.run('save', () => updateAssignment(write.latest(edit.assignment, assignments), patch), `Changes to ${edit.name} saved.`, 'toast-assignment');
              }}
            />
          </>
        ) : null}
      </Dialog>
      <Dialog open={removal !== null} title="Remove person" testId="dialog-assignment-delete" onClose={write.close}>
        {removal ? (
          <EntryConfirm
            testId="project-assignmentform-delete"
            confirmLabel="Remove"
            pendingLabel="Removing…"
            pending={write.pending}
            failure={write.failure}
            preview={{ projectId, ...more, operations: assignmentPreview({ kind: 'delete', assignment: write.latest(removal.assignment, assignments) }) }}
            onCancel={write.close}
            onConfirm={() => void write.run('delete', () => deleteAssignment(write.latest(removal.assignment, assignments)), `${removal.name} removed from the project.`, 'toast-assignment')}
          >
            <p>Remove <strong>{removal.name}</strong> from this project?</p>
          </EntryConfirm>
        ) : null}
      </Dialog>
      {state !== null && state.kind === 'handover' && dependencies ? <HandoverDialog projectId={projectId} assignment={state.assignment} name={state.name} assignments={assignments} dependencies={dependencies} onClose={onClose} /> : null}
    </>
  );
}
