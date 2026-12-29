// OWN-D112 (UI-303, P03-AC-19): the bar shown while projects are selected in the table, and the Bulk edit dialog. One Save is one change set.
import { useRef, useState } from 'react';
import { Button, Dialog, labelOf } from '../../components/index.ts';
import { EntryForm, useEntryWrite } from '../../components/entry/index.ts';
import type { FormField } from '../../components/entry/index.ts';
import type { FieldContext } from '../project/projectFields.ts';
import { BULK_VALUES, CLEAR_GROUP, bulkFailure, bulkOperations, validateBulk } from './bulkForm.ts';
import type { BulkField, BulkValues } from './bulkForm.ts';
import type { ProjectRow } from './projects.ts';
import { applyBulk } from './writes.ts';

const projects = (n: number): string => `${n} ${n === 1 ? 'project' : 'projects'}`;

export function BulkBar({ count, onEdit, onShift, onClear }: { count: number; onEdit: (opener: HTMLElement) => void; /** R3-FLUENT (UI-708). */ onShift: (opener: HTMLElement) => void; onClear: () => void }) {
  return (
    <div className="projects-bulkbar" role="group" aria-label="Selected projects" data-testid="projects-bulkbar">
      <span role="status" data-testid="projects-bulkbar-count">{projects(count)} selected</span>
      <Button size="sm" variant="primary" testId="projects-bulkbar-edit" onClick={(event) => onEdit(event.currentTarget)}>Edit selected…</Button>
      <Button size="sm" testId="projects-bulkbar-shift" onClick={(event) => onShift(event.currentTarget)}>Shift dates…</Button>
      <Button size="sm" testId="projects-bulkbar-clear" onClick={onClear}>Clear selection</Button>
    </div>
  );
}

/**
 * `live` are the selected rows as the page holds them now. The form works on the rows it opened with, so a re-read behind it does not let a save pass over
 * someone else's change without a word; once the server has said so, it goes on from the versions read since.
 */
export function BulkDialog({ rows: live, context, onClose, onSaved }: { rows: readonly ProjectRow[]; context: FieldContext; onClose: () => void; onSaved: () => void }) {
  const [opened] = useState(live);
  const [rebased, setRebased] = useState(false);
  const rows = rebased ? live : opened;
  const saved = useRef(false); // refs: read when the write ends, long after the render that started it
  const sent = useRef<ReturnType<typeof bulkOperations>>([]);
  const write = useEntryWrite<BulkField>((error) => { const failure = bulkFailure(error, sent.current, rows); if (failure.conflict) setRebased(true); return failure; }, () => { onClose(); if (saved.current) onSaved(); });
  const none = { value: '', label: 'No change' };
  const goals = context.goals.map((goal) => ({ value: goal.id, label: goal.name }));
  const fields: readonly FormField<BulkValues>[] = [
    { name: 'groupId', label: 'Group', kind: 'select', options: [none, { value: CLEAR_GROUP, label: 'No group' }, ...context.groups.map((group) => ({ value: group.id, label: group.name }))] },
    { name: 'addGoals', label: 'Add goals', kind: 'checks', optional: true, options: goals },
    { name: 'removeGoals', label: 'Remove goals', kind: 'checks', optional: true, options: goals },
    { name: 'health', label: 'Health', kind: 'select', options: [none, ...['on-track', 'at-risk', 'off-track'].map((value) => ({ value, label: labelOf('health', value) }))] },
    { name: 'addTags', label: 'Add tags', optional: true, hint: 'Separate tags with commas or spaces.' },
    { name: 'removeTags', label: 'Remove tags', optional: true },
    { name: 'lifecycle', label: 'Status', kind: 'select', options: [none, { value: 'active', label: 'Active' }, { value: 'paused', label: 'Paused' }], hint: 'To complete, defer or cancel a project, use its own status menu.' },
    { name: 'reason', label: 'Reason', optional: true, hint: 'Kept in the change history.' },
  ];
  return (
    <Dialog open title={`Edit ${projects(rows.length)}`} testId="dialog-projects-bulk" onClose={write.close}>
      <EntryForm<BulkValues>
        testId="projects-bulkform"
        fields={fields}
        initial={BULK_VALUES}
        validate={(values) => validateBulk(rows, values)}
        preview={{ projectId: '', operations: (values) => bulkOperations(rows, { ...values, reason: '' }) }}
        pending={write.pending}
        failure={write.failure}
        onCancel={write.close}
        onSubmit={(values) => {
          const operations = bulkOperations(rows, values);
          sent.current = operations;
          void write.run('save', async () => { const written = await applyBulk(operations, values.reason); saved.current = true; return written; }, `${projects(operations.length)} changed.`, 'toast-projects-bulk');
        }}
      >
        <p className="entry-line" data-testid="projects-bulkform-names">{rows.map((row) => row.title).join(', ')}</p>
      </EntryForm>
    </Dialog>
  );
}
