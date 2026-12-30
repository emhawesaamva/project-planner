// OWN-D158 (OPS-410, UI 4.14): Settings, System: the state of the server, for the owner. One read (`system.status`), asked when the page opens and
// again with Refresh; nothing here changes anything and nothing is fetched from anywhere but this server. Nobody but the owner has the tab, and
// for anybody else the page asks nothing and says whose it is.
import { Link } from 'react-router';
import { Button, DataTable, ErrorState, LoadingState } from '../../components/index.ts';
import type { Column } from '../../components/index.ts';
import { useSession } from '../../api/queries.ts';
import { useSettingsDoc, useSystemStatus } from './queries.ts';
import { isOwner } from './settings.ts';
import { collectionRows, noNotice, shownNotices, systemGroups } from './system.ts';

const COLUMNS: Column<{ name: string; count: number }>[] = [
  { key: 'name', header: 'Collection', render: (row) => row.name },
  { key: 'count', header: 'Records', render: (row) => row.count.toLocaleString('en-US') },
];

export function SystemSection() {
  const session = useSession();
  const owner = isOwner(session.data);
  const settings = useSettingsDoc();
  const status = useSystemStatus(owner);
  if (session.isPending) return <LoadingState area="settings" label="Loading the state of the server" />;
  if (!owner) {
    return (
      <>
        <p className="muted" data-testid="settings-note-owner-only">Only the owner can see the state of the server.</p>
        <span className="sr-only" data-testid="settings-ready" />
      </>
    );
  }
  if (status.isPending || settings.isPending) return <LoadingState area="settings" label="Loading the state of the server" />;
  if (!status.data) return <ErrorState area="settings" error={status.error} onRetry={() => void status.refetch()} />;
  const data = status.data;
  const timezone = settings.data?.timezone ?? 'UTC';
  const groups = systemGroups(data, timezone);
  const notices = shownNotices(data);
  return (
    <>
      <p className="muted">The state of this server as it was read when the page opened. Nothing here is fetched from anywhere else, and nothing here can be changed.</p>
      <p>
        <Button size="sm" testId="settings-system-refresh" disabled={status.isFetching} onClick={() => void status.refetch()}>Refresh</Button>{' '}
        <span className="muted" role="status" data-testid="settings-system-state">{status.isFetching ? 'Reading the state of the server.' : status.isError ? 'The state could not be read again; this is the last one read.' : ''}</span>
      </p>
      {settings.data ? null : (
        <p data-testid="settings-system-utc">The settings could not be read, so the times on this page are in UTC, not in your time zone. <Button size="sm" testId="settings-system-settings-retry" disabled={settings.isFetching} onClick={() => void settings.refetch()}>Read the settings again</Button></p>
      )}
      <section className="settings-block" aria-labelledby="settings-system-notices-title" data-testid="settings-system-notices">
        <h2 id="settings-system-notices-title">To look at</h2>
        {notices.length === 0 ? <p data-testid="settings-system-notices-none">{noNotice(groups)}</p> : (
          <ul className="settings-notices">
            {notices.map((notice) => <li key={notice} className="settings-warning" data-testid="settings-system-notice"><span aria-hidden="true">⚠ </span>{notice}</li>)}
          </ul>
        )}
      </section>
      {groups.map((group) => (
        <section key={group.id} className="settings-block" aria-labelledby={`settings-system-${group.id}-title`} data-testid={`settings-system-${group.id}`}>
          <h2 id={`settings-system-${group.id}-title`}>{group.title}</h2>
          {group.note ? <p className="muted">{group.note}</p> : null}
          <dl className="settings-list">
            {group.rows.map((row) => (
              <div key={row.id} className="settings-row">
                <dt>{row.label}</dt>
                <dd data-testid={`settings-system-${row.id}`}>{row.warning ? <><span aria-hidden="true">⚠ </span><span className="sr-only">Warning: </span></> : null}{row.text}</dd>
              </div>
            ))}
          </dl>
          {group.id === 'backup' ? <p className="muted">The backup is described in <Link to="/settings/general">General</Link>.</p> : null}
        </section>
      ))}
      <section className="settings-block" aria-labelledby="settings-system-records-title" data-testid="settings-system-records">
        <h2 id="settings-system-records-title">Records in the database</h2>
        <p className="muted">An estimate for each collection, as the database keeps it.</p>
        <div className="settings-table"><DataTable columns={COLUMNS} rows={collectionRows(data)} rowKey={(row) => row.name} caption="Records in each collection" testId="settings-system-records-table" /></div>
      </section>
      <span className="sr-only" data-testid="settings-ready" />
    </>
  );
}
