// R3-UNDO (OWN-D138, UI-147): the Undo history: what was changed on screen and through the connector, newest first, with Undo and Redo, for the owner and a
// planner. Another role is told so and nothing is read: the history of changes is internal (Part 5, group G04). The server decides whether a change can still be undone; its reason is shown in the row and in the toast.
import { useState } from 'react';
import { Link } from 'react-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api, unwrapRead } from '../../api/client.ts';
import { useSession, useSettings } from '../../api/queries.ts';
import { Button, Chip, DataTable, EmptyState, ErrorState, LoadingState, PageTitle, useUndo, useUndoBusy } from '../../components/index.ts';
import type { Column } from '../../components/index.ts';
import { canPlan } from '../settings/settings.ts';
import { CHANNELS, channelText, historyRows, stateText, timeText } from './history.ts';
import type { HistoryRow } from './history.ts';
import './history.css';

const PAGE = 50;

function useHistory(enabled: boolean) {
  return useInfiniteQuery({
    queryKey: ['undo-history'],
    enabled,
    initialPageParam: '',
    queryFn: ({ pageParam }) => unwrapRead(() => api.GET('/changes', { params: { query: { channel: CHANNELS as never, expand: 'labels', limit: PAGE, ...(pageParam === '' ? {} : { cursor: pageParam }) } } })),
    getNextPageParam: (last) => (last.page.hasMore ? last.page.nextCursor ?? undefined : undefined),
  });
}

export function HistoryPage() {
  const session = useSession();
  const writer = canPlan(session.data);
  const history = useHistory(writer);
  const settings = useSettings();
  const undo = useUndo();
  const busy = useUndoBusy();
  const [refused, setRefused] = useState<Readonly<Record<string, string>>>({}); // by change set; empty once it was done after all
  const timezone = settings.data?.timezone;

  const reverse = async (row: HistoryRow) => {
    if (row.offer === null || busy !== null) return;
    const why = await undo.reverse(row.offer, { id: row.change.id, text: `${row.text}.` });
    setRefused((now) => ({ ...now, [row.change.id]: why ?? '' }));
  };

  const columns: Column<HistoryRow>[] = [
    { key: 'at', header: 'When', render: (row) => <span className="num">{timezone ? timeText(row.change.at, timezone) : ''}</span> },
    { key: 'channel', header: 'Made', render: (row) => <Chip testId={`history-channel-${row.change.id}`}>{channelText(row.change.channel)}</Chip> },
    {
      key: 'change', header: 'Change',
      render: (row) => (
        <div className="history-change">
          <span className="history-line history-phone muted">{channelText(row.change.channel)}, {timezone ? timeText(row.change.at, timezone) : ''}</span>
          <span data-testid={`history-text-${row.change.id}`}>{row.text}</span>{row.again ? <span className="muted"> (redone)</span> : null}
          {row.projects.length > 0 ? <span className="history-line muted">In {row.projects.slice(0, 3).map((project, index) => <span key={project.key}>{index > 0 ? ', ' : ''}<Link to={`/projects/${project.key}`}>{project.title}</Link></span>)}{row.projects.length > 3 ? ` and ${row.projects.length - 3} more` : ''}</span> : null}
          {row.reason ? <span className="history-line muted">Reason: {row.reason}</span> : null}
          {row.undone ? <span className="history-line" data-testid={`history-state-${row.change.id}`}>{stateText(row, timezone ?? 'UTC')}</span> : null}
          {refused[row.change.id] ? <span className="history-line field-error" data-testid={`history-refused-${row.change.id}`}>{refused[row.change.id]}</span> : null}
        </div>
      ),
    },
    {
      key: 'actions', header: 'Actions',
      render: (row) => (row.offer === null ? <span className="muted">None</span> : (
        // one button whose word changes, so the keyboard stays on it; it is not switched off while it works, or it would lose the keyboard
        <Button size="sm" aria-disabled={busy !== null || undefined} aria-label={`${row.offer === 'undo' ? 'Undo' : 'Redo'}: ${row.text}`} testId={`history-button-${row.change.id}`} onClick={(event) => { if (event.detail < 2) void reverse(row); }}>
          {row.offer === 'undo' ? 'Undo' : 'Redo'}
        </Button>
      )),
    },
  ];

  if (!writer) {
    return (
      <section data-testid="history-section-closed">
        <PageTitle>Undo history</PageTitle>
        <p className="muted">Only the owner and a planner can open the Undo history.</p>
      </section>
    );
  }
  const rows = historyRows(history.data?.pages.flatMap((page) => page.data) ?? []);
  return (
    <section data-testid="history-page">
      <PageTitle>Undo history</PageTitle>
      <p className="muted">Changes made on screen and through the connector, newest first. Undo puts back what a change replaced. It is refused when something the change replaced has been changed since, or when the record is gone.</p>
      {history.isPending ? <LoadingState area="history" label="Loading the history" /> : !history.data ? <ErrorState area="history" error={history.error} onRetry={() => void history.refetch()} /> : (
        <>
          {rows.length === 0 ? <EmptyState area="history" title="No changes yet" /> : (
            <div className="history-table"><DataTable columns={columns} rows={rows} rowKey={(row) => row.change.id} caption="Undo history" testId="history-table" rowTestId={(row) => `history-row-${row.change.id}`} regionLabel="Undo history table" /></div>
          )}
          {history.isFetchNextPageError ? <p role="alert" className="field-error">The earlier changes could not be loaded. Try again.</p> : null}
          {history.hasNextPage ? <p><Button testId="history-button-more" disabled={history.isFetchingNextPage} onClick={() => void history.fetchNextPage()}>{history.isFetchingNextPage ? 'Loading…' : 'Show earlier changes'}</Button></p> : null}
          <span className="sr-only" data-testid="history-ready" />
        </>
      )}
    </section>
  );
}
