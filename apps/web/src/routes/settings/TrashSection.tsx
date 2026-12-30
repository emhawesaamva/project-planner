// OWN-D111: Settings, Trash: the deleted projects and people, and Restore for the owner. Owner 2026-12-30: and Delete permanently, which asks first and is
// offered nowhere else.
import { useRef, useState } from 'react';
import { Button, DataTable, EmptyState, ErrorState, LoadingState } from '../../components/index.ts';
import type { Column } from '../../components/index.ts';
import { useOpenerFocus, useQuickWrite } from '../../components/entry/index.ts';
import { useSession } from '../../api/queries.ts';
import { formatDate } from '../../dates.ts';
import { DeletePermanentlyDialog } from './DeletePermanently.tsx';
import { useTrash } from './queries.ts';
import { clickFailure, trashOrder } from './reference.ts';
import type { TrashRow } from './reference.ts';
import { isOwner } from './settings.ts';
import { restore, useThenReread } from './writes.ts';

export function TrashSection() {
  const trash = useTrash();
  const session = useSession();
  const thenReread = useThenReread();
  const quick = useQuickWrite((error) => clickFailure(error, 'record'));
  const intro = useRef<HTMLParagraphElement>(null);
  const [asked, setAsked] = useState<TrashRow | null>(null); // the record whose permanent delete is asked about
  const remember = useOpenerFocus(asked !== null, intro); // back to its button, or here when its row is gone
  if (trash.isPending) return <LoadingState area="settings" label="Loading the deleted records" />;
  if (!trash.data) return <ErrorState area="settings" error={trash.error} onRetry={() => void trash.refetch()} />;

  const owner = isOwner(session.data);
  const put = async (row: TrashRow) => {
    await quick.run(row.id, () => thenReread(restore(row), 'filter-options'), `${row.kind === 'project' ? 'Project' : 'Person'} "${row.name}" restored.`, 'toast-settings');
    if (document.activeElement === null || document.activeElement === document.body) intro.current?.focus(); // the row and its button are gone
  };
  const columns: Column<TrashRow>[] = [
    { key: 'name', header: 'Name', render: (row) => <span data-testid={`settings-trash-${row.id}-name`}>{row.name}</span> },
    { key: 'kind', header: 'Record', render: (row) => (row.kind === 'project' ? (row.archived ? 'Project (archived)' : 'Project') : 'Person') },
    { key: 'deleted', header: 'Deleted', render: (row) => formatDate(row.deletedAt.slice(0, 10)) },
    ...(owner ? [{
      key: 'actions', header: 'Actions',
      render: (row: TrashRow) => (
        <span className="settings-actions">
          <Button size="sm" disabled={quick.isBusy(row.id)} aria-label={`Restore ${row.name}`} testId={`settings-trash-${row.id}-restore`} onClick={() => void put(row)}>{quick.isBusy(row.id) ? 'Restoring…' : 'Restore'}</Button>
          <Button size="sm" disabled={quick.isBusy(row.id)} aria-label={`Delete permanently: ${row.name}`} testId={`settings-trash-${row.id}-purge`} onClick={(event) => { remember(event.currentTarget); setAsked(row); }}>Delete permanently</Button>
        </span>
      ),
    }] : []),
  ];
  return (
    <>
      <p ref={intro} tabIndex={-1} className="muted">Deleted projects and people are kept here until they are restored or deleted permanently. A restored project returns with its tasks, milestones and people; one that was archived returns archived, to Settings, Projects.{owner ? ' What is deleted permanently cannot be brought back.' : ' Only the owner can restore them or delete them permanently.'}</p>
      {quick.error ? <p role="alert" className="field-error" data-testid="settings-error-quick">{quick.error}</p> : null}
      {trash.data.length === 0 ? <EmptyState area="settings" title="Nothing has been deleted" /> : (
        <div className="settings-table"><DataTable columns={columns} rows={trashOrder(trash.data)} rowKey={(row) => row.id} caption="Deleted projects and people" testId="settings-trash-table" rowTestId={(row) => `settings-trash-${row.id}`} regionLabel="Deleted records table" /></div>
      )}
      {asked ? <DeletePermanentlyDialog key={asked.id} row={asked} onClose={() => setAsked(null)} /> : null}
      <span className="sr-only" data-testid="settings-ready" />
    </>
  );
}
