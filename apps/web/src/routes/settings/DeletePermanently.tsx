// Owner 2026-12-30 ("In the trash, give me a "Delete Permanently" button."): the question before one record in Trash is deleted for good. It names the record and
// says what goes with it (the server's dry run, read when it opens), that nothing brings it back, and that the history stays. The keyboard starts on Cancel.
import { useState } from 'react';
import { Button, Dialog, ErrorState, LoadingState } from '../../components/index.ts';
import { EntryConfirm, useEntryWrite } from '../../components/entry/index.ts';
import { useTrashRecord } from './queries.ts';
import type { TrashRow } from './reference.ts';
import { FOR_GOOD, HISTORY_STAYS, elsewhereLines, freeText, goesText, purgeFailure } from './trash.ts';
import type { TrashRecord } from './trash.ts';
import { deletePermanently, useThenReread } from './writes.ts';

const TITLE = 'Delete permanently';

function PurgeForm({ record, onChanged, onClose }: { record: TrashRecord; onChanged: () => void; onClose: () => void }) {
  const thenReread = useThenReread();
  const write = useEntryWrite((error) => {
    onChanged();
    return purgeFailure(error, record.kind);
  }, onClose);
  const project = record.kind === 'project';
  return (
    <Dialog open title={TITLE} testId="dialog-settings-purge" onClose={write.close}>
      <EntryConfirm
        testId="settings-purge"
        confirmLabel={`Delete ${record.kind} permanently`}
        pending={write.pending}
        failure={write.failure}
        onCancel={write.close}
        onConfirm={() => void write.run('delete', () => thenReread(deletePermanently(record), 'filter-options'), `${project ? 'Project' : 'Person'} "${record.name}" deleted permanently.`, 'toast-settings')}
      >
        <p>Delete the {record.kind} <strong>{record.name}</strong>{record.key === null ? '' : ` (${record.key})`} permanently?</p>
        <p data-testid="settings-purge-holds">{goesText(record)}</p>
        {elsewhereLines(record).length > 0 ? <ul data-testid="settings-purge-elsewhere">{elsewhereLines(record).map((line) => <li key={line}>{line}</li>)}</ul> : null}
        <p><strong>{FOR_GOOD}</strong> {freeText(record.kind)}</p>
        <p>{HISTORY_STAYS}</p>
      </EntryConfirm>
    </Dialog>
  );
}

export function DeletePermanentlyDialog({ row, onClose }: { row: TrashRow; onClose: () => void }) {
  // held once read: the re-read of the page after the delete must not ask for a record that is gone. After a refusal it is read
  // again, and a record that is no longer in Trash then leaves the list behind this too (`useTrashRecord`).
  const [record, setRecord] = useState<TrashRecord | null>(null);
  const read = useTrashRecord(row.id, record === null);
  if (record === null && read.data && !read.isFetching) setRecord(read.data);
  if (record !== null) return <PurgeForm record={record} onChanged={() => void read.refetch().then((again) => { if (again.data) setRecord(again.data); })} onClose={onClose} />;
  return (
    <Dialog open title={TITLE} testId="dialog-settings-purge" onClose={onClose}>
      {read.isError && !read.isFetching ? <ErrorState area="settings-purge" error={read.error} onRetry={() => void read.refetch()} /> : <LoadingState area="settings-purge" rows={3} label="Reading what goes with it" />}
      <div className="dialog-actions"><Button testId="dialog-settings-purge-close" onClick={onClose}>Close</Button></div>
    </Dialog>
  );
}
