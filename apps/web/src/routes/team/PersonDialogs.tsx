// OWN-D132 (OWN-D124): Add person, Edit person and Delete person on Team. A person who leaves is made inactive (Status in Edit), which keeps them on
// their projects at no work; Delete is the owner's, and while something names the person the server refuses it and the dialog offers Deactivate instead.
import { useState } from 'react';
import { Dialog } from '../../components/index.ts';
import { CONFLICT_MESSAGE, EntryConfirm, EntryForm, useEntryWrite } from '../../components/entry/index.ts';
import type { FormField } from '../../components/entry/index.ts';
import { inactiveNote, useOwned } from '../person/owned.ts';
import { useThenReread } from '../settings/writes.ts';
import { EMPTY_PERSON, KIND_OPTIONS, STATUS_OPTIONS, emailNote, personBody, personFailure, personInUse, personOperation, personPatch, personSentences, personValues, validatePerson, withoutEmail } from './personForm.ts';
import type { PersonValues } from './personForm.ts';
import type { TeamPerson } from './team.ts';
import { createPerson, deletePerson, updatePerson } from './writes.ts';

export type PersonDialogState = { kind: 'add' } | { kind: 'edit' | 'delete'; person: TeamPerson };

const FIELDS: readonly FormField<PersonValues>[] = [
  { name: 'name', label: 'Name' },
  { name: 'kind', label: 'Kind', kind: 'select', options: KIND_OPTIONS, hint: 'A stakeholder has no capacity and takes on no work.' },
  { name: 'company', label: 'Company', optional: true },
  { name: 'status', label: 'Status', kind: 'select', options: STATUS_OPTIONS, hint: 'An inactive person does no work on any project.' },
];

export function PersonDialogs({ state, people, onClose }: { state: PersonDialogState | null; people: readonly TeamPerson[]; onClose: () => void }) {
  // kept until the dialog closes: once the delete was refused the button is Deactivate, also when that is refused in turn
  const [used, setUsed] = useState<string | null>(null);
  const write = useEntryWrite(personFailure, () => { setUsed(null); onClose(); });
  const thenReread = useThenReread();
  const edited = state?.kind === 'edit' ? state.person : null;
  const removed = state?.kind === 'delete' ? state.person : null;
  const now = removed ? write.latest(removed, people) : null;
  const refused = removed ? personInUse(write.error, removed.name) : null;
  if (refused !== null && refused !== used) setUsed(refused);
  const instead = used !== null && now !== null && now.active !== false;
  const failure = instead && write.failure?.conflict ? { ...write.failure, message: `${CONFLICT_MESSAGE}. Deactivate again to make them inactive as they are now, or Cancel.` } : write.failure;
  // OWN-D169: a person who is set to Inactive stays the owner of their open dependencies, so the form names them; read as the dialog opens
  const leaver = edited ?? (instead ? removed : null);
  const owned = useOwned(leaver !== null && leaver.active !== false ? leaver.id : null);
  const ownedNote = leaver === null ? null : inactiveNote(leaver.name, owned);
  const deactivate = now === null || !instead ? null : personOperation(now, { active: false });
  return (
    <>
      <Dialog open={state?.kind === 'add'} title="Add person" testId="dialog-person-add" onClose={write.close}>
        {state?.kind === 'add' ? (
          <EntryForm<PersonValues>
            testId="person-addform"
            fields={FIELDS}
            initial={EMPTY_PERSON}
            validate={validatePerson}
            pending={write.pending}
            failure={write.failure}
            onCancel={write.close}
            onSubmit={(values) => { const body = personBody(values); void write.run('save', () => thenReread(createPerson(body), 'filter-options'), `${body.name} added.`, 'toast-person'); }}
          />
        ) : null}
      </Dialog>
      <Dialog open={edited !== null} title="Edit person" testId="dialog-person-edit" onClose={write.close}>
        {edited ? (
          <EntryForm<PersonValues>
            key={edited.id}
            testId="person-editform"
            fields={FIELDS}
            initial={personValues(edited)}
            validate={validatePerson}
            read={(field, values) => { const note = field === 'kind' ? emailNote(write.latest(edited, people), values.kind) : field === 'status' && edited.active !== false && values.status === 'inactive' ? ownedNote : null; return note === null ? null : { ok: true, value: values[field], note }; }}
            preview={{ projectId: '', operations: (values) => { const now = write.latest(edited, people); return personOperation(now, withoutEmail(now, personPatch(edited, values))); }, say: personSentences }}
            pending={write.pending}
            failure={write.failure}
            onCancel={write.close}
            onSubmit={(values) => {
              const now = write.latest(edited, people);
              const patch = withoutEmail(now, personPatch(edited, values));
              if (Object.keys(patch).length === 0) { write.close(); return; }
              void write.run('save', () => thenReread(updatePerson(now, patch), 'filter-options'), `Changes to ${edited.name} saved.${patch.email === null ? ' Their e-mail address was removed.' : ''}`, 'toast-person');
            }}
          />
        ) : null}
      </Dialog>
      <Dialog open={removed !== null} title="Delete person" testId="dialog-person-delete" onClose={write.close}>
        {removed && now ? (
          <EntryConfirm
            testId="person-delete"
            confirmLabel={instead ? 'Deactivate' : 'Delete'}
            pendingLabel={instead ? 'Saving…' : 'Deleting…'}
            confirmVariant={instead ? 'primary' : 'danger'}
            pending={write.pending}
            failure={refused === null ? failure : null}
            preview={{ projectId: '', operations: deactivate, say: personSentences }}
            onCancel={write.close}
            onConfirm={() => void (instead
              ? write.run('save', () => thenReread(updatePerson(now, { active: false }), 'filter-options'), `${removed.name} is now inactive.`, 'toast-person')
              : write.run('delete', () => thenReread(deletePerson(now), 'filter-options'), `${removed.name} deleted. You can restore them in Settings, under Trash.`, 'toast-person'))}
          >
            <p>Delete <strong>{removed.name}</strong>?</p>
            {used ? <p role="alert" data-testid="person-delete-used">{used}{instead ? ' Deactivate them instead: they stay on the list and do no work on any project.' : ''}</p> : null}
            {instead && ownedNote ? <p data-testid="person-delete-owned">{ownedNote}</p> : null}
          </EntryConfirm>
        ) : null}
      </Dialog>
    </>
  );
}
