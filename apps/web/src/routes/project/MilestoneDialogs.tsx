// R2-PAGE step 3: the Add / Edit dialog and the Delete confirmation of a milestone or a deadline, after the Waits form (OWN-D26). A delete the
// server refuses because tasks or dependencies name the milestone shows the counts and offers "Detach and delete" (`detach=true`; P04-AC-21).
import { useState } from 'react';
import { Dialog } from '../../components/index.ts';
import { formatDate } from '../../dates.ts';
import { EntryConfirm, EntryForm, useEntryWrite } from '../../components/entry/index.ts';
import type { FormField } from '../../components/entry/index.ts';
import { createMilestone, deleteMilestone, updateMilestone } from './entryWrites.ts';
import type { AddExtras, MilestoneWritten } from './entryWrites.ts';
import type { Saved } from '../../api/writes.ts';
import { EMPTY_MILESTONE, bodyOf, canUnpin, changedFields, deleteReferenced, lastNumber, milestoneFailure, milestonePreview, numberSentences, readDate, shiftedText, validateMilestone, valuesOf } from './milestoneForm.ts';
import type { MilestoneKind, MilestoneRules, MilestoneValues } from './milestoneForm.ts';
import type { Milestone } from './project.ts';

/** `count`: the project's milestones when the form opened (OWN-D85). The page may be read again under an open form; the number in it, untouched, must still mean the end. */
export type MilestoneDialogState = { kind: 'add'; as: MilestoneKind; count: number } | { kind: 'edit'; milestone: Milestone; count: number } | { kind: 'delete'; milestone: Milestone } | { kind: 'unpin'; milestone: Milestone };

interface Props {
  state: MilestoneDialogState | null;
  projectId: string;
  /** The project's milestones without the deadlines, in number order (OWN-D85): the names of the ones that make room. */
  milestones: readonly Milestone[];
  /** The milestones and the deadlines as the page holds them now: a save after a version conflict names the version read then (OWN-D126). */
  rows: readonly Milestone[];
  event: boolean;
  dates: MilestoneRules['dates'];
  onClose: () => void;
  /** R3-NAV: quick add. */
  quick?: AddExtras;
}

const FIELDS: readonly FormField<MilestoneValues>[] = [
  { name: 'name', label: 'Name' },
  { name: 'date', label: 'Date', kind: 'date' },
  { name: 'number', label: 'Number', hint: '1 is first. The others move to make room.' }, // after the date: name, Tab, date stays the way in (P3)
  { name: 'deadlineType', label: 'Type', kind: 'select', options: [{ value: '', label: 'Choose…' }, { value: 'hard', label: 'Hard' }, { value: 'soft', label: 'Soft' }] },
  { name: 'doneWhen', label: 'Done when', kind: 'textarea', optional: true },
];

/** Both dialogs; `state` null keeps them closed. Always mounted so focus returns to the control that opened them. */
export function MilestoneDialogs({ state, projectId, milestones, rows, event, dates, onClose, quick }: Props) {
  const kind: MilestoneKind = state === null ? 'milestone' : state.kind === 'add' ? state.as : state.milestone.kind;
  const [detach, setDetach] = useState(false); // the pre-flight has been shown: the next delete detaches the references
  const done = () => { setDetach(false); onClose(); };
  const write = useEntryWrite((error, action) => milestoneFailure(error, action, kind, state?.kind === 'unpin' ? 'unpin' : action), done);
  const form = state !== null && state.kind !== 'delete' && state.kind !== 'unpin' ? state : null;
  const removal = state !== null && state.kind === 'delete' ? state.milestone : null;
  const unpin = state !== null && state.kind === 'unpin' ? state.milestone : null; // OWN-D80
  const noun = kind === 'deadline' ? 'Deadline' : 'Milestone';
  const rules: MilestoneRules = { kind, event, dates, count: form?.count ?? 0, stored: form?.kind === 'edit' ? form.milestone : undefined };
  const referenced = removal ? deleteReferenced(write.error) : null;
  const fields = FIELDS.filter((field) => (kind === 'deadline' ? field.name !== 'doneWhen' && field.name !== 'number' : field.name !== 'deadlineType')).map((field) => (field.name === 'date' && !(kind === 'deadline' || event)
    ? { ...field, optional: true, ...(form?.kind === 'edit' && canUnpin(form.milestone, event) ? { action: { label: 'Unpin', text: '', testId: 'project-milestoneform-unpin' } } : {}) }
    : field));

  /** One write and its toast: "Milestone "QA" saved. It is number 2 now. "Build" moved down one." The renumbering is the server's answer (OWN-D85). */
  const send = (action: 'save' | 'delete', work: () => Promise<MilestoneWritten & Pick<Saved, 'open'>>, done: string, number?: number | null) => {
    let shifted = '';
    void write.run(action, async () => {
      const written = await work();
      shifted = shiftedText(written.sideEffects, milestones, 'moved');
      return written;
    }, () => [done, number == null ? '' : `It is number ${number} now.`, shifted === '' ? '' : `${shifted}.`].filter(Boolean).join(' '), 'toast-milestone');
  };

  return (
    <>
      <Dialog open={form !== null} title={form?.kind === 'edit' ? `Edit ${kind}` : `Add ${kind}`} testId="dialog-milestone-form" onClose={write.close}>
        {form ? (
          <EntryForm<MilestoneValues>
            key={form.kind === 'edit' ? form.milestone.id : `add-${kind}`}
            testId="project-milestoneform"
            today={dates.today}
            fields={fields}
            initial={form.kind === 'edit' ? valuesOf(form.milestone) : { ...EMPTY_MILESTONE, number: kind === 'milestone' ? String(lastNumber(rules)) : '' }}
            validate={(values) => validateMilestone(values, rules)}
            read={(field, values) => (field === 'date' ? readDate(values, rules) : null)}
            preview={{
              projectId,
              operations: (values) => (form.kind === 'add'
                ? milestonePreview({ kind: 'add', projectId, body: bodyOf(values, rules) })
                : milestonePreview({ kind: 'edit', milestone: write.latest(form.milestone, rows), patch: changedFields(form.milestone, values, rules) })),
              say: (data, values) => {
                const to = (form.kind === 'add' ? bodyOf(values, rules) : changedFields(form.milestone, values, rules)).number;
                return numberSentences(data.sideEffects, milestones, to == null ? null : { to, from: form.kind === 'edit' ? form.milestone.number : null });
              },
            }}
            pending={write.pending}
            failure={write.failure}
            onCancel={write.close}
            onSubmit={(values) => {
              const body = bodyOf(values, rules);
              if (form.kind === 'add') {
                send('save', async () => { const made = await createMilestone(projectId, body); return quick ? { ...made, open: quick.added(made.id) } : made; }, `${noun} "${body.name}" added.`, body.number);
                return;
              }
              const patch = changedFields(form.milestone, values, rules);
              if (Object.keys(patch).length === 0) { write.close(); return; }
              send('save', () => updateMilestone(write.latest(form.milestone, rows), patch), `${noun} "${body.name}" saved.`, patch.number);
            }}
          >
            {form.kind === 'add' ? quick?.extra : null}
          </EntryForm>
        ) : null}
      </Dialog>
      {/* OWN-D80: one ordinary `milestones.update` with `date` null; the line under the question is the server's dry run of it */}
      <Dialog open={unpin !== null} title="Unpin" testId="dialog-milestone-unpin" onClose={write.close}>
        {unpin ? (
          <EntryConfirm
            testId="project-milestoneform-unpin-confirm"
            confirmLabel="Unpin"
            pendingLabel="Saving…"
            confirmVariant="primary"
            pending={write.pending}
            failure={write.failure}
            preview={{ projectId, operations: milestonePreview({ kind: 'edit', milestone: write.latest(unpin, rows), patch: { date: null } }) }}
            onCancel={write.close}
            onConfirm={() => send('save', () => updateMilestone(write.latest(unpin, rows), { date: null }), `Milestone "${unpin.name}" unpinned.`)}
          >
            <p>Clear the date {formatDate(write.latest(unpin, rows).date ?? unpin.date ?? '')} of <strong>{unpin.name}</strong>? It then follows its tasks.</p>
          </EntryConfirm>
        ) : null}
      </Dialog>
      <Dialog open={removal !== null} title={`Delete ${kind}`} testId="dialog-milestone-delete" onClose={() => { if (!write.pending) setDetach(false); write.close(); }}>
        {removal ? (
          <EntryConfirm
            testId="project-milestoneform-delete"
            confirmLabel={referenced || detach ? 'Detach and delete' : `Delete ${kind}`}
            pending={write.pending}
            failure={referenced ? null : write.failure}
            preview={{ projectId, operations: milestonePreview({ kind: 'delete', milestone: write.latest(removal, rows), detach: detach || referenced !== null }), say: (data) => numberSentences(data.sideEffects, milestones, null) }}
            onCancel={() => { if (!write.pending) setDetach(false); write.close(); }}
            onConfirm={() => {
              const withDetach = detach || referenced !== null;
              setDetach(withDetach);
              send('delete', () => deleteMilestone(write.latest(removal, rows), withDetach), `${noun} "${removal.name}" deleted.`);
            }}
          >
            <p>Delete the {kind} <strong>{removal.name}</strong>?</p>
            {referenced ? (
              <p role="alert" data-testid="project-milestoneform-delete-referenced">
                {referenced.text} Detach and delete removes the milestone from them and deletes it.
              </p>
            ) : null}
          </EntryConfirm>
        ) : null}
      </Dialog>
    </>
  );
}
