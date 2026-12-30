// R3-WHATIF (OWN-D138, OWN-D144): the What if screen at `/what-if`, for the owner and a planner. The projects with their start dates; a start changed here is
// not saved. The server works out what would follow (`changes.preview`, OWN-D123) and the screen shows it beside the plan as it is: each End date, and each
// person's load by month. Apply all writes every start as one change set with one Undo (OWN-D139); Discard drops them.
// Owner 2026-12-30: every column of the project table sorts, and the filters of Projects and one of its own hide rows of it (`table.ts`, `useTable.ts`); both are in the URL.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { retryRateLimited } from '../../api/rate-limit.ts';
import { refreshAfterWrite } from '../../api/writes.ts';
import { ApiError } from '../../api/errors.ts';
import { useSession } from '../../api/queries.ts';
import { Button, Chip, DataTable, Dialog, EmptyState, ErrorState, FilterFields, FilteredEmptyState, LoadingState, PageTitle, parseFilters, useUndo } from '../../components/index.ts';
import type { Column } from '../../components/index.ts';
import { EntryConfirm, WaitingLine, entryFailure, failureLine, outcomeUnknown, staleAfterRefusal, useOpenerFocus } from '../../components/entry/index.ts';
import type { PreviewOp } from '../../components/entry/index.ts';
import { WAITING_NAMED, waitingText } from '../../components/entry/preview.ts';
import { LIMITED_TEXT } from '../../components/entry/usePreview.ts';
import { formatDate, serverText } from '../../dates.ts';
import { applyOperations, count } from '../fluent/changes.ts';
import { useLoad } from '../workload/queries.ts';
import { useFieldContext } from '../project/ProjectEdit.tsx';
import { endText, fromPlanRow, parseSort, sortParam } from '../projects/projects.ts';
import type { ProjectRow } from '../projects/projects.ts';
import { usePlanProjects } from '../projects/queries.ts';
import { canPlan } from '../settings/settings.ts';
import type { CellChange } from '../team/capacityForm.ts';
import { LoadCompare } from './LoadCompare.tsx';
import { StartField } from './StartField.tsx';
import { useDraft, whatIfDraft } from './draft.ts';
import type { Draft } from './draft.ts';
import { SORT_KEYS, serverQuery, sortValuesOf, visibleRows } from './table.ts';
import type { SortKey } from './table.ts';
import { CHANGED_ONLY, useHeld, useLeavingByPointer, useTableFilters } from './useTable.ts';
import { useClosedProjects, useWhatIfAnswer } from './queries.ts';
import type { WhatIfAnswer } from './queries.ts';
import { allInPlan, appliedText, compareLoad, effectLines, endOf, leftOutText, movesOf, operationsOf, overLines, tooMany, WAITING_HEAD, waitingLines, warningLines, withStarts, workLines } from './whatif.ts';
import './whatif.css';

const NO_FILTERS = parseFilters(new URLSearchParams());
const NO_UNITS = { units: 'days', hoursPerDay: 7.5 } as const; // the start field reads no Scope
const NAMED = 5;
const NO_CELLS: readonly CellChange[] = [];

function failedText(error: unknown): string {
  if (error instanceof ApiError && error.status === 429) return 'Too many requests, so the effect was not worked out. Wait a moment, then try again.';
  if (staleAfterRefusal(error)) return 'The plan changed meanwhile, so the effect was not worked out. The plan was read again: try again.';
  if (error instanceof ApiError && error.status === 422) return `The effect could not be worked out: ${failureLine(entryFailure(error, { noun: 'plan', action: 'save' }))}`;
  return 'The effect could not be worked out. Nothing can be applied until it is.';
}

function Lines({ lines, testId, named = NAMED }: { lines: readonly string[]; testId: string; named?: number }) {
  const [all, setAll] = useState(false);
  if (lines.length === 0) return null;
  const more = lines.length - named;
  return (
    <>
      <ul data-testid={testId}>{(all ? lines : lines.slice(0, named)).map((line) => <li key={line}>{line}</li>)}</ul>
      {more > 0 ? <Button size="sm" variant="ghost" aria-expanded={all} testId={`${testId}-more`} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show ${more} more`}</Button> : null}
    </>
  );
}

export function WhatIfPage() {
  if (!canPlan(useSession().data)) {
    return (
      <section data-testid="whatif-section-closed">
        <PageTitle>What if</PageTitle>
        <p className="muted">Only the owner and a planner can open What if.</p>
      </section>
    );
  }
  return <WhatIfScreen />;
}

interface Sent { draft: Draft; operations: readonly PreviewOp[]; previewHash: string; moves: number }

function WhatIfScreen() {
  const { params, setParams, live, filters, changed, setChanged, menus, chips, clear } = useTableFilters();
  const sort = parseSort(params.get('sort'), SORT_KEYS);
  const query = serverQuery(filters);
  const asks = query !== null; // some filters are the server's to answer; the others are worked out here
  const plan = usePlanProjects({});
  const filtered = usePlanProjects(query);
  const load = useLoad(NO_FILTERS, null);
  const closed = useClosedProjects(true);
  const context = useFieldContext(NO_UNITS);
  const draft = useDraft();
  const undo = useUndo();
  const queryClient = useQueryClient();

  const rows = useMemo(() => (plan.data ?? []).map(fromPlanRow), [plan.data]);
  // the draft is judged against the whole plan: a change the filter hides is still counted, shown in the figures and applied
  const moves = useMemo(() => movesOf(rows, draft), [rows, draft]);
  // OWN-D172: what was sent and never answered, until the draft is changed. Apply all sends it again as it was, whatever the page has read since, and no preview is asked meanwhile
  const [sent, setSent] = useState<Sent | null>(null);
  const lost = sent !== null && sent.draft === draft ? sent : null;
  const operations = useMemo(() => lost?.operations ?? operationsOf(moves.rows, draft), [lost, moves, draft]);
  const limit = tooMany(operations.length);
  const [applying, setApplying] = useState(false);
  const answer = useWhatIfAnswer(limit === null ? operations : [], applying || lost !== null);
  const result = answer.data?.valid === true && answer.data.impact !== null ? { ...answer.data, impact: answer.data.impact } : null;
  const held = moves.rows.length;
  const read = lost !== null && held === 0; // the plan was read again: no start that was sent is a change to what is on screen
  const inPlan = lost !== null && allInPlan(lost.operations, moves);
  const impact = read ? null : result?.impact ?? null;
  // not while it is open whether they were saved: a start that is in the plan by now is part of what is sent again
  useEffect(() => { if (!applying && lost === null) whatIfDraft.drop(moves.same); }, [moves, applying, lost]);

  const [unread, setUnread] = useState<ReadonlySet<string>>(new Set());
  const onUnread = useCallback((id: string, on: boolean) => setUnread((now) => {
    if (now.has(id) === on) return now;
    const next = new Set(now);
    if (on) next.add(id); else next.delete(id);
    return next;
  }), []);

  const [waiting, setWaiting] = useState<number | null>(null);
  const [refused, setRefused] = useState<{ draft: Draft; text: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  const openedBy = useOpenerFocus(asking, top);

  const ready: Sent | null = lost ?? (result === null ? null : { draft, operations, previewHash: result.previewHash, moves: held });
  const why = lost !== null ? (unread.size > 0 ? 'A what-if start is not entered yet, or is not a date.' : null) : held === 0 ? 'There is no what-if start to apply.'
    : limit ?? (moves.conflicts.size > 0 ? 'Decide first which start to use where someone changed it.'
      : unread.size > 0 ? 'A what-if start is not entered yet, or is not a date.'
        : answer.state === 'failed' ? 'What the starts would do could not be worked out.'
          : answer.state !== 'ready' ? 'What the starts would do is still being worked out.'
            : result === null ? 'The server would refuse these starts.' : null);

  async function apply() {
    if (why !== null || applying || ready === null) return;
    setApplying(true);
    setRefused(null);
    try {
      const written = await undo.during(() => retryRateLimited(() => applyOperations(ready.operations, ready.previewHash), { onWait: setWaiting }));
      undo.saved(written, appliedText(ready.moves), 'toast-whatif');
      setSent(null);
      try { await refreshAfterWrite(queryClient, { untilLimited: true }); } catch { /* the write succeeded; a failed re-read shows its own error state */ }
      whatIfDraft.clear();
      top.current?.focus();
    } catch (error) {
      setSent(outcomeUnknown(error) ? ready : null);
      const stale = staleAfterRefusal(error);
      if (stale) { try { await refreshAfterWrite(queryClient, { untilLimited: true }); } catch { /* the page shows its own error */ } }
      setRefused({ draft, text: stale ? 'The plan changed since this result was worked out. Nothing was saved. The plan was read again: check the result, then apply again.' : failureLine(entryFailure(error, { noun: 'plan', action: 'save' })) });
    } finally {
      setWaiting(null);
      setApplying(false);
    }
  }

  const ends = useMemo(() => new Map(impact ? rows.map((row) => [row.id, endOf(row, draft[row.id]?.start ?? null, impact)] as const) : []), [rows, draft, impact]);
  const compare = useMemo(() => (load.data ? compareLoad(load.data.data, impact) : null), [load.data, impact]);
  const after = useMemo(() => (load.data && impact?.loadAfter ? withStarts(load.data.data, impact.loadAfter) : null), [load.data, impact]);
  const titles = useMemo(() => new Map(rows.map((row) => [row.id, row.title] as const)), [rows]);

  // Owner 2026-12-30: the table is put in order, and "Changed by the what-if only" is worked out, when a start is entered: never while one is being typed (an answer
  // to an earlier start may come then) and not before the click that leaves the field has landed. A row whose start is in hand, or not entered yet, stays in the table.
  const [at, setAt] = useState<string | null>(null);
  const leaving = useLeavingByPointer();
  const now = useMemo(() => ({
    draft,
    values: new Map(rows.map((row) => [row.id, sortValuesOf(row, draft[row.id]?.start ?? null, impact)] as const)),
    changed: new Set([...moves.rows.map((row) => row.id), ...[...ends].filter(([, end]) => end.kind !== 'none').map(([id]) => id), ...unread, ...(at === null ? [] : [at])]),
  }), [rows, draft, impact, moves, ends, unread, at]);
  const view = useHeld(now, leaving || (at !== null && unread.has(at)));
  const shown = visibleRows(rows, filters, asks && filtered.data ? new Set(filtered.data.map((row) => row.id)) : null, changed ? view.changed : null);
  const shownIds = new Set(shown.map((row) => row.id));
  const hidden = moves.rows.filter((row) => !shownIds.has(row.id)).length;
  // the row just entered may have gone out of sight with its focus
  const followed = useRef(draft);
  const sorted = sort !== null;
  useEffect(() => {
    if (followed.current === view.draft) return;
    followed.current = view.draft;
    if (sorted) document.activeElement?.closest('.whatif-start')?.scrollIntoView({ block: 'nearest' });
  }, [view, sorted]);

  const endCell = (row: ProjectRow) => {
    if (held === 0) return { text: endText(row).text, difference: 'No change', kind: 'none' };
    return ends.get(row.id) ?? { text: '—', difference: answer.state === 'waiting' ? 'Calculating…' : 'Not known', kind: 'none' };
  };
  const columns = ([
    {
      key: 'project', header: 'Project',
      render: (row) => (
        <div className="whatif-project">
          <Link to={`/projects/${row.key}`}>{row.title}</Link>
          {row.type === 'event' ? <> <Chip>Event</Chip></> : null}
          {row.lifecycle === 'paused' ? <> <Chip>Paused</Chip></> : null}
          {moves.rows.includes(row) ? <> <Chip variant="warn" testId={`whatif-changed-${row.key}`}>Changed here</Chip></> : null}
        </div>
      ),
    },
    { key: 'group', header: 'Group', render: (row) => row.groupName ?? '—' },
    { key: 'start', header: 'Start now', render: (row) => <span className="num" data-testid={`whatif-now-${row.key}`}>{row.startDate ? formatDate(row.startDate) : '—'}</span> },
    { key: 'whatif', header: 'What-if start', render: (row) => <div onFocus={() => setAt(row.id)} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setAt(null); }}><StartField row={row} start={moves.same.includes(row.id) ? null : draft[row.id]?.start ?? null} conflict={moves.conflicts.has(row.id)} context={context} disabled={applying} onUnread={onUnread} /></div> },
    { key: 'end', header: 'End now', render: (row) => <span className="num" data-testid={`whatif-end-${row.key}`}>{endText(row).text}</span> },
    { key: 'whatifEnd', header: 'What-if End', render: (row) => { const end = endCell(row); return <span className="num whatif-end" data-kind={end.kind} data-testid={`whatif-newend-${row.key}`}>{end.text}</span>; } },
    { key: 'difference', header: 'Difference', render: (row) => { const end = endCell(row); return <span className="whatif-end" data-kind={end.kind} data-testid={`whatif-difference-${row.key}`}>{end.difference}</span>; } },
  ] satisfies (Column<ProjectRow> & { key: SortKey })[]).map((column): Column<ProjectRow> => ({ ...column, sortValue: (row) => view.values.get(row.id)?.[column.key] ?? null }));
  const onSort = (next: typeof sort) => { const to = live(); const value = sortParam(next); if (value === null) to.delete('sort'); else to.set('sort', value); setParams(to, { replace: true }); };

  let table;
  if (asks && filtered.isError && !filtered.data) table = <ErrorState area="whatif" error={filtered.error} onRetry={() => void filtered.refetch()} />;
  else if (rows.length === 0) table = <EmptyState area="whatif" title="No project can move">Projects that are not closed are listed here with their start dates.</EmptyState>;
  else if (asks && !filtered.data) table = <LoadingState area="whatif" label="Loading the projects" />;
  else if (shown.length === 0) table = <FilteredEmptyState area="whatif" title="No projects match the filters." chips={chips.map(({ key, text }) => ({ key, label: text }))} onClear={clear} />;
  else table = <div className="whatif-table"><DataTable columns={columns} rows={shown} sort={sort} onSortChange={onSort} rowKey={(row) => row.id} caption="Projects with their start and End dates, now and with the what-if starts, in plan order unless a column sorts them" testId="whatif-table-projects" rowTestId={(row) => `whatif-row-${row.key}`} regionLabel="Projects and their start dates" /></div>;

  const first = [plan, load].find((query) => query.isError && query.data === undefined);
  const settled = plan.data !== undefined && load.data !== undefined && context.today !== '' && (!asks || (filtered.data !== undefined && !filtered.isPlaceholderData));
  return (
    <section data-testid="whatif-section-page">
      <div ref={top} tabIndex={-1} className="whatif-top">
        <PageTitle>What if</PageTitle>
        <p className="muted">Change start dates to see what would follow. Nothing is saved until you apply it. A project moves as it does when you edit its start: its open dated milestones and waits go with it, an event moves whole, and deadlines stay.</p>
      </div>
      {first ? <ErrorState area="whatif" error={first.error} onRetry={() => { for (const query of [plan, load]) if (query.isError) void query.refetch(); }} /> : !plan.data ? <LoadingState area="whatif" label="Loading the projects" /> : (
        <>
          {held > 0 || lost !== null || moves.gone.length > 0 ? (
            <div className="banner banner-warn whatif-bar" data-testid="whatif-banner">
              <p role="status" data-testid="whatif-banner-count">
                {lost === null ? <strong>{count(held, 'what-if change')} not saved.</strong> : <strong>It is not known whether {count(lost.moves, 'what-if change')} {lost.moves === 1 ? 'was' : 'were'} saved.</strong>}
                {inPlan ? ` The plan has ${lost.moves === 1 ? 'this start' : 'these starts'} now. Apply all again sends the same change, and it is saved only once.` : ''}
                {hidden > 0 ? ` ${hidden} ${hidden === 1 ? 'is' : 'are'} hidden by the filter. Hidden changes still count in the load and are applied too.` : ''}
                {moves.gone.length > 0 ? ` ${count(moves.gone.length, 'project')} you changed here ${moves.gone.length === 1 ? 'is' : 'are'} no longer in the plan${lost === null ? ' and left out' : ''}.` : ''}
              </p>
              <span className="whatif-actions">
                <Button variant="primary" testId="whatif-button-apply" aria-disabled={why !== null || applying || undefined} aria-describedby={why === null ? undefined : 'whatif-why'} onClick={() => void apply()}>{applying ? 'Applying…' : 'Apply all'}</Button>
                <Button testId="whatif-button-discard" disabled={applying} onClick={(event) => { openedBy(event.currentTarget); setAsking(true); }}>Discard</Button>
              </span>
              {why !== null && (held > 0 || lost !== null) ? <p id="whatif-why" className="muted" data-testid="whatif-why">Apply is off. {why}</p> : null}
              {waiting !== null ? <WaitingLine seconds={waiting} testId="whatif-apply-waiting" /> : null}
              {refused !== null && refused.draft === draft ? <p role="alert" className="field-error" data-testid="whatif-apply-error">{refused.text}</p> : null}
            </div>
          ) : null}
          <Effects answer={answer} held={lost?.moves ?? held} limit={limit}>
            {result && compare && !read ? (
              <>
                <ul data-testid="whatif-effects">{[...effectLines(held, [...ends.values()], result.sideEffects, workLines(result.impact, titles)), ...overLines(compare)].map((line) => <li key={line}>{line}</li>)}</ul>
                {result.impact.waitingChanges.length > WAITING_NAMED ? (
                  <div className="entry-dependents" data-testid="whatif-dependents">
                    <p>{WAITING_HEAD}</p>
                    <Lines lines={waitingLines(result.impact.waitingChanges)} testId="whatif-waiting" named={WAITING_NAMED} />
                  </div>
                ) : waitingText(result.impact.waitingChanges) ? <p className="entry-dependents" data-testid="whatif-dependents">{waitingText(result.impact.waitingChanges)}</p> : null}
                <Lines lines={warningLines(result, titles)} testId="whatif-warnings" />
              </>
            ) : null}
          </Effects>
          <div id="filters" tabIndex={-1}>
            <FilterFields menus={menus} textLabel="Text in the brief" chips={chips} onClear={clear} result={{ shown: shown.length, total: rows.length, noun: 'projects' }} />
            <label className="whatif-everyone"><input type="checkbox" data-testid="whatif-input-changed" checked={changed} onChange={(event) => setChanged(event.target.checked)} /> <span>{CHANGED_ONLY}</span></label>
          </div>
          {closed.data && closed.data.titles.length > 0 ? <p className="muted" data-testid="whatif-left-out">{leftOutText(closed.data)}</p> : null}
          {table}
          {compare && load.data ? <LoadCompare compare={compare} data={load.data.data} after={after} changes={impact?.load.changedCells ?? NO_CELLS} today={load.data.today} moved={held > 0} known={impact !== null} /> : <LoadingState area="whatif-load" label="Loading the load" />}
          {settled ? <span className="sr-only" data-testid="whatif-ready" /> : null}
        </>
      )}
      {asking ? (
        <Dialog open title="Discard the what-if changes?" testId="dialog-whatif-discard" onClose={() => setAsking(false)}>
          <EntryConfirm testId="whatif-discard" confirmLabel="Discard" pending={false} failure={null} onCancel={() => setAsking(false)} onConfirm={() => { whatIfDraft.clear(); setAsking(false); }}>
            {lost !== null ? <p>It is not known whether the last Apply all was saved. Discard does not take back what was saved.</p> : <p>{held === 0 ? 'The changes held here are dropped.' : `The what-if start of ${count(held, 'project')} is dropped.`} The plan stays as it is.</p>}
          </EntryConfirm>
        </Dialog>
      ) : null}
    </section>
  );
}

/** What the starts would do, above the table. While a newer answer is worked out the last one stays, marked. */
function Effects({ answer, held, limit, children }: { answer: WhatIfAnswer; held: number; limit: string | null; children: React.ReactNode }) {
  const invalid = answer.state === 'ready' && answer.data !== null && !answer.data.valid ? [...new Set(answer.data.errors.map((error) => serverText(error.message)))].join(' ') : null;
  return (
    <section aria-labelledby="whatif-effects-title" className="whatif-effects" data-testid="whatif-result" data-state={limit === null ? answer.state : 'limit'} aria-busy={answer.state === 'waiting' || answer.state === 'limited'}>
      <h2 id="whatif-effects-title">What would follow</h2>
      <div role="status">
        {held === 0 ? <p className="muted">No what-if start yet. Change one in the table.</p> : null}
        {limit !== null ? <p className="field-error">{limit}</p> : null}
        {answer.state === 'waiting' ? <p className="muted" data-testid="whatif-calculating">Calculating…</p> : null}
        {answer.state === 'limited' ? <p data-testid="whatif-limited">{LIMITED_TEXT} Nothing can be applied until it is answered.</p> : null}
        {answer.state === 'failed' ? <p className="field-error" data-testid="whatif-failed">{failedText(answer.error)}</p> : null}
        {invalid !== null ? <p className="field-error" data-testid="whatif-invalid">This cannot be saved: {invalid}</p> : null}
      </div>
      {answer.state === 'failed' ? <Button size="sm" testId="whatif-button-retry" onClick={answer.again}>Try again</Button> : null}
      {children}
    </section>
  );
}
