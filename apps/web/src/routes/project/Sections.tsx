// R1-PAGE: the sections of the project page, in the wiki page's order (UI 4.4): Plan brief, Milestones (with their deadlines), Plan tasks, Waits,
// Assignments, Dependencies, Schedule notes and Dated items (UI-927). Each is a table with its own loading, empty and error states.
// R2-PAGE (OWN-D57): for the owner and a planner (`canWriteWaits`, the rule of the Waits form, OWN-D26) the brief, the milestones and deadlines,
// the tasks, the people and the dependencies carry their entry controls (add, edit, delete or resolve, the status menus); everyone else reads
// the sections as they were. Schedule notes and Dated items stay read-only. No explain button (later releases).
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { UseQueryResult } from '@tanstack/react-query';
import { Button, Chip, DataTable, EmptyState, ErrorState, LoadingState, Markdown, StatusPill, Tooltip, labelOf, safeLink, useUndo } from '../../components/index.ts';
import type { Column } from '../../components/index.ts';
import { formatDate, serverText, sourcedDate, weekdayDate } from '../../dates.ts';
import { useSession, useSettings, useToday } from '../../api/queries.ts';
import { LIMITED_TEXT, retryRateLimited, waitingText } from '../../api/rate-limit.ts';
import { refreshAfterWrite } from '../../api/writes.ts';
import { lateMilestoneIds, lateStatus, upperFirst } from '../late.ts';
import { applyPlannedMoves, moveFailure, plannedMoves } from './milestoneMoves.ts';
import type { PlannedMilestone, PlannedMove } from './milestoneMoves.ts';
import { useTargetProjects } from './queries.ts';
import { EditGroup, InlineEdit, StatusMenu, entryFailure, failureLine, useOpenerFocus, useQuickWrite } from '../../components/entry/index.ts';
import { setDependencyStatus, setMilestoneStatus, setTaskStatus, taskStatusUnsettled, updateAssignment } from './entryWrites.ts';
import { AllocationEdit } from './AllocationEdit.tsx';
import { cellFailure, currentCellText, parseRole } from './assignmentForm.ts';
import { DependencyDialogs } from './DependencyDialogs.tsx';
import type { DependencyDialogState } from './DependencyDialogs.tsx';
import { DEPENDENCY_STATUS, canResolve, dateRemovedText } from './dependencyForm.ts';
import { sayLoad } from './statusInfo.ts';
import { PeopleDialogs } from './PeopleDialogs.tsx';
import type { PeopleDialogState } from './PeopleDialogs.tsx';
import { TaskDialogs } from './TaskDialogs.tsx';
import type { TaskDialogState } from './TaskDialogs.tsx';
import { TASK_STATUS } from './taskForm.ts';
import { TaskStatusDialog, taskStatusSaid } from './TaskStatusDialog.tsx';
import { useTaskStatusAsk } from './useTaskStatusAsk.ts';
import { TaskRefs } from './TaskRefs.tsx';
import { MilestoneDialogs } from './MilestoneDialogs.tsx';
import type { MilestoneDialogState } from './MilestoneDialogs.tsx';
import { MILESTONE_STATUS, canUnpin, milestoneStatusSaid } from './milestoneForm.ts';
import { PasteDialog } from '../paste/PasteDialog.tsx';
import { FollowUpDialog } from '../fluent/FollowUpDialog.tsx';
import { hasFollowUps } from '../fluent/followUps.ts';
import type { DoneItem, FollowUps } from '../fluent/followUps.ts';
import { readFollowUps } from '../fluent/reads.ts';
import { ProjectEdit, useFieldContext } from './ProjectEdit.tsx';
import { WaitDialogs } from './WaitDialogs.tsx';
import type { WaitDialogState } from './WaitDialogs.tsx';
import { canWriteWaits } from './waitForm.ts';
import type { ProjectBundle } from './queries.ts';
import {
  DASH, DATE_TIP, PLAN_LIFECYCLES, TRACKER_STATE, datedRows, effort, footerText, milestoneLabel, jiraSearchUrl, milestoneOrder, neededBy, pageRowId, projectNotes, projectRowHref, taskGroups, taskSummary, waitLabel, waitRows, waitSummary, personLine,
} from './project.ts';
import type { Wait, Assignment, DatedRow, Dependency, ExternalRef, Milestone, PlanProject, ScheduleNoteRow, Sizing, Task, TrackerData, TrackerRow, UnitContext } from './project.ts';

/** Owner 2026-12-22: a thumbtack for "pin to its planned date" (one in a row, two for all). An original line drawing in the style of the navigation icons: `currentColor`, no fill, hidden from assistive technology (the button carries the name). */
function PinIcon() {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M8 3h8M9 3v6l-3 4h12l-3-4V3M12 13v8" />
    </svg>
  );
}

// ---- shared pieces -------------------------------------------------------------------------------------------------------

/** One section: a labelled region that is also a target of the panel's links (`tabIndex=-1`). */
function Section({ id, title, testId, children, aside }: { id: string; title: string; testId: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section id={id} tabIndex={-1} aria-labelledby={`${id}-heading`} className="project-section" data-testid={testId}>
      <h2 id={`${id}-heading`} className="project-section-title">{title}</h2>
      {aside}
      {children}
    </section>
  );
}

/** Shows the section's own loading skeleton or error with Retry (UI 4.4 States) until every read it needs has an answer. */
function Needs({ area, queries, children }: { area: string; queries: UseQueryResult<unknown>[]; children: () => ReactNode }) {
  // OWN-D17: a failed background re-fetch keeps the data on screen; only a read that never answered shows the error
  const unanswered = (query: UseQueryResult<unknown>) => query.isError && query.data === undefined;
  if (queries.some(unanswered)) {
    const failed = queries.filter(unanswered);
    return <ErrorState area={`project-${area}`} error={failed[0]?.error} onRetry={() => failed.forEach((query) => void query.refetch())} />;
  }
  if (queries.some((query) => query.isPending)) return <LoadingState area={`project-${area}`} rows={3} label="Loading" />;
  return <>{children()}</>;
}

const Dash = () => <span className="muted">{DASH}</span>;

/** R2-PAGE: the refusal of a one-click write (a status) as one line; the page has been read again when it was behind. */
const quickFailure = (noun: string) => (error: unknown): string => {
  const failure = entryFailure(error, { noun, action: 'save' });
  return failure.conflict ? `${failure.message} The page shows the latest version now; try again.` : failureLine(failure);
};

/** R2-PAGE: the server's today and the fiscal year start, for the date fields of the dialogs. */
export function useEntryDates(): { today: string; fiscalYearStartMonth: number } {
  const today = useToday();
  const settings = useSettings();
  return { today: today.data ?? '', fiscalYearStartMonth: settings.data?.fiscalYearStartMonth ?? 1 };
}

function refChips(refs: readonly ExternalRef[], jira: string | null, testId: string) {
  if (refs.length === 0) return null;
  return (
    <>
      {refs.map((ref) => {
        const href = ref.url ?? (ref.system === 'jira' && jira ? `${jira.replace(/\/$/, '')}/browse/${ref.key}` : null);
        const link = href ? safeLink(href) : null;
        return (
          <Chip key={`${ref.system}:${ref.key}`} testId={`${testId}-${ref.key}`}>
            {link ? <a href={link.href} target="_blank" rel="noopener noreferrer nofollow">{ref.key}</a> : ref.key}
          </Chip>
        );
      })}
    </>
  );
}

export { refChips };

const ownerName = (bundle: ProjectBundle, id: string | null): string => (id === null ? DASH : bundle.people.get(id)?.name ?? DASH);
/** OWN-D80: the date cell of a milestone nobody dated: its planned date, marked and said as calculated, or "No date yet". Nothing is claimed until the read is in. */
function UndatedDate({ planned, loading, testId }: { planned: string | null; loading: boolean; testId: string }) {
  if (planned !== null) return <Tooltip text="Calculated"><span className="project-date-calculated" data-testid={testId}>{weekdayDate(planned)}<span className="sr-only">, calculated from the tasks</span></span></Tooltip>;
  return <span className="muted">{loading ? '…' : 'No date yet'}</span>;
}
const dateText = (date: string | null): ReactNode => (date === null ? <Dash /> : weekdayDate(date));

// ---- Plan brief ----------------------------------------------------------------------------------------------------------

/** OWN-D11: the Plan brief is one free-text field. Its line breaks are kept (`.project-brief-text`), it carries no sub-labels and is not internal. */
export function BriefSection({ bundle, units }: { bundle: ProjectBundle; units: UnitContext }) {
  const brief = bundle.project.brief;
  const session = useSession();
  const context = useFieldContext(units);
  const canWrite = canWriteWaits(session.data); // R2-PAGE: the owner and a planner edit the brief in place
  const shown = brief ? <div className="project-brief-text"><Markdown source={brief} testId="project-brief-text" /></div> : <EmptyState area="project-brief" title="No plan brief yet" />;
  return (
    <Section id="project-section-brief" title="Plan brief" testId="project-section-brief">
      <div className="project-brief" data-testid="project-brief">
        {canWrite ? <EditGroup><ProjectEdit field="brief" project={bundle.project} context={context} display={shown} affordance="text" /></EditGroup> : shown}
      </div>
    </Section>
  );
}

// ---- Milestones ----------------------------------------------------------------------------------------------------------

export function MilestonesSection({ bundle, sizing, plan, jira }: { bundle: ProjectBundle; sizing: UseQueryResult<Sizing>; plan: UseQueryResult<PlanProject>; jira: string | null }) {
  const all = bundle.milestones;
  const governs = new Set(plan.data?.deadlines.filter((d) => d.governing).map((d) => d.milestoneId));
  const holder = sizing.data?.schedule?.driver === 'milestone' ? sizing.data.schedule.lastMilestoneId : null;
  // OWN-D80: a milestone with no entered date reads at its planned date, which comes with `plan.project`
  const planned = new Map(((plan.data?.milestones ?? []) as unknown as PlannedMilestone[]).map((m) => [m.id, m.plannedDate] as const));
  const milestones = milestoneOrder(all.filter((m) => m.kind === 'milestone')); // OWN-D85: by number
  // UC-36: a milestone the schedule notes call past and not done reads "Late by N days", the Roadmap's words; the server decides which
  const lateIds = lateMilestoneIds(plan.data?.scheduleNotes);
  const deadlines = milestoneOrder(all.filter((m) => m.kind === 'deadline'));

  // OWN-D62, OWN-D80: a milestone with no entered date is offered a pin at its planned date (owner 2026-12-29: never one that is pinned already); one change set per click
  const session = useSession();
  const queryClient = useQueryClient();
  const undo = useUndo();
  const canWrite = canWriteWaits(session.data);
  // owner 2026-12-22: the buttons stay while the plan is read again (they flashed and the table jumped); they are off until it is back
  const moves = canWrite ? plannedMoves(milestones, plan.data?.milestones as unknown as PlannedMilestone[] | undefined) : [];
  const moveAllLabel = moves.length === 1 ? 'Pin 1 milestone to its planned date' : `Pin all ${moves.length} milestones to their planned dates`;
  const moveOf = new Map(moves.map((move) => [move.id, move] as const));
  const [moving, setMoving] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const runMoves = async (chosen: readonly PlannedMove[]) => {
    if (moving || chosen.length === 0) return;
    setMoving(true);
    setMoveError(null);
    try {
      const written = await undo.during(() => retryRateLimited(() => applyPlannedMoves(chosen), { onWait: (seconds) => setMoveError(seconds === null ? null : waitingText(seconds)) })); // P1 (OWN-D68)
      const only = chosen[0];
      undo.saved(written, chosen.length === 1 && only ? `Milestone "${only.name}" pinned to ${formatDate(only.to)}.` : `${chosen.length} milestones pinned to their planned dates.`, 'toast-milestone-move');
    } catch (error) {
      setMoveError(moveFailure(error));
    }
    try {
      await refreshAfterWrite(queryClient); // also after a refusal: a 409 means the page was stale
    } catch {
      // a failed re-read shows its own error state on the page
    }
    setMoving(false);
  };
  const moveLink = (m: Milestone): ReactNode => {
    const move = moveOf.get(m.id);
    if (!move) return null;
    return (
      <>
        {' '}
        <Tooltip text={`Pin to ${formatDate(move.to)}`}>
          <Button
            size="sm"
            disabled={moving || plan.isFetching}
            testId={`project-milestone-${m.number}-move`}
            aria-label={`Pin to ${formatDate(move.to)}: milestone ${m.name}, its planned date`}
            onClick={() => void runMoves([move])}
          >
            <PinIcon />
          </Button>
        </Tooltip>
      </>
    );
  };

  // R2-PAGE step 3: add, edit, delete and the status menu, for the owner and a planner
  const dates = useEntryDates();
  const event = bundle.project.type === 'event';
  const [dialog, setDialog] = useState<MilestoneDialogState | null>(null);
  const addButton = useRef<HTMLButtonElement | null>(null);
  const remember = useOpenerFocus(dialog !== null, addButton);
  const open = (state: MilestoneDialogState, trigger: HTMLElement) => { remember(trigger); setDialog(state); };
  const status = useQuickWrite(quickFailure('milestone'));
  // R3-FLUENT (UI-706): what still waits on a milestone is read at the click; when there is something, the dialog asks and does the write
  const [followUps, setFollowUps] = useState<{ item: DoneItem; found: FollowUps } | null>(null);
  const rememberPill = useOpenerFocus(followUps !== null, addButton);
  const itemOf = (m: Milestone): DoneItem => ({ id: m.id, version: m.version, kind: m.kind, name: m.name, date: m.date, plannedDate: planned.get(m.id) ?? null });
  const liveItem = bundle.milestones.find((m) => m.id === followUps?.item.id);
  const statusCell = (m: Milestone, pill: ReactNode): ReactNode => (canWrite ? (
    <StatusMenu
      label={`Status of ${m.kind} ${m.name}`}
      value={m.status}
      options={MILESTONE_STATUS}
      busy={status.isBusy(m.id)}
      testId={`project-milestone-status-${m.id}`}
      onChange={(next) => void status.run(m.id, async () => {
        const found = next === 'done' ? await readFollowUps({ kind: 'milestone', id: m.id, projectId: bundle.project.id }) : null;
        if (found && hasFollowUps(found)) {
          if (document.activeElement instanceof HTMLElement) rememberPill(document.activeElement); // the menu has put the focus back on its pill
          setFollowUps({ item: itemOf(m), found });
          return null;
        }
        const written = await setMilestoneStatus(m, next);
        return { ...written, ...milestoneStatusSaid(m, next, written.dateSet) };
      }, `${m.kind === 'deadline' ? 'Deadline' : 'Milestone'} "${m.name}" saved.`)}
    >
      {pill}
    </StatusMenu>
  ) : pill);
  const actions: Column<Milestone> = {
    key: 'actions',
    header: 'Actions',
    render: (m) => (
      <span className="row-actions">
        <Button size="sm" aria-label={`Edit ${m.kind} ${m.name}`} testId={`project-milestone-edit-${m.id}`} onClick={(e) => open({ kind: 'edit', milestone: m, count: milestones.length }, e.currentTarget)}>Edit</Button>
        {canUnpin(m, event) ? <Button size="sm" aria-label={`Unpin: milestone ${m.name}`} testId={`project-milestone-unpin-${m.id}`} onClick={(e) => open({ kind: 'unpin', milestone: m }, e.currentTarget)}>Unpin</Button> : null}
        <Button size="sm" variant="danger" aria-label={`Delete ${m.kind} ${m.name}`} testId={`project-milestone-delete-${m.id}`} onClick={(e) => open({ kind: 'delete', milestone: m }, e.currentTarget)}>Delete</Button>
      </span>
    ),
  };

  const columns: Column<Milestone>[] = [
    { key: 'number', header: '#', numeric: true, render: (m) => <span data-testid={`project-milestone-${m.number}-number`}>{m.number}</span> },
    { key: 'name', header: 'Name', render: (m) => <span className="name-cell" data-testid={`project-milestone-${m.number}-name`}><span className="name-cell-text">{m.name}</span>{' '}{refChips(m.externalRefs, jira, `project-milestone-${m.number}-ref`)}</span>, title: (m) => m.name },
    { key: 'doneWhen', header: 'Done when', render: (m) => (m.doneWhen ? <Markdown source={m.doneWhen} /> : <Dash />) },
    {
      key: 'date',
      header: 'Date',
      render: (m) => (m.date === null
        ? <span data-testid={`project-milestone-${m.number}-date`}><UndatedDate planned={planned.get(m.id) ?? null} loading={plan.isPending} testId={`project-milestone-${m.number}-calculated`} />{moveLink(m)}</span>
        : (
          <span data-testid={`project-milestone-${m.number}-date`}>
            <span className="project-date" title={DATE_TIP} data-testid={`project-milestone-${m.number}-fixed`}>{weekdayDate(m.date)}</span>
            {m.id === holder ? <> <Chip variant="info" testId={`project-milestone-${m.number}-holds`}>Holds the End date</Chip></> : null}
            {moveLink(m)}
          </span>
        )),
    },
    {
      key: 'status',
      header: 'Status',
      render: (m) => {
        const late = lateStatus({ ...m, date: m.date ?? planned.get(m.id) ?? null }, lateIds, plan.data?.today);
        return (
          <span data-testid={`project-milestone-${m.number}-status`} data-state={m.status === 'done' ? 'done' : late ? 'late' : 'open'}>
            {statusCell(m, late ? <span className="pill"><span aria-hidden="true">⚠</span><span>{upperFirst(late)}</span></span> : <StatusPill kind={m.status === 'done' ? 'done' : 'upcoming'} />)}
          </span>
        );
      },
    },
  ];

  // OWN-D37: a milestone or a deadline has no owner, no date confirmation, no actual date and no resourcing flag
  const deadlineColumns: Column<Milestone>[] = [
    { key: 'name', header: 'Name', render: (m) => <span className="name-cell" data-testid={`project-deadline-${m.id}-name`}><span className="name-cell-text">{m.name}</span>{' '}{refChips(m.externalRefs, jira, `project-deadline-${m.id}-ref`)}</span>, title: (m) => m.name },
    { key: 'date', header: 'Date', render: (m) => <span data-testid={`project-deadline-${m.id}-date`}>{dateText(m.date)}</span> },
    {
      key: 'type',
      header: 'Type',
      render: (m) => (m.deadlineType === null
        ? <Chip variant="warn" testId={`project-deadline-${m.id}-type`}>Deadline type not set</Chip>
        : <span data-testid={`project-deadline-${m.id}-type`}>{labelOf('milestone.deadlineType', m.deadlineType)}</span>),
    },
    {
      key: 'flags',
      header: 'Flags',
      render: (m) => (
        <span data-testid={`project-deadline-${m.id}-flags`}>
          {governs.has(m.id) ? <Chip variant="info">Governs</Chip> : null}
          {!governs.has(m.id) ? <Dash /> : null}
        </span>
      ),
    },
    { key: 'status', header: 'Status', render: (m) => statusCell(m, m.status === 'done' ? <StatusPill kind="done" /> : <StatusPill kind="upcoming" />) },
  ];
  if (canWrite) { columns.push(actions); deadlineColumns.push(actions); }
  const add = canWrite ? (
    <p className="project-section-bar row-actions">
      <Button ref={addButton} variant="primary" testId="project-milestone-add" onClick={(e) => open({ kind: 'add', as: 'milestone', count: milestones.length }, e.currentTarget)}>Add milestone</Button>
      <Button testId="project-deadline-add" onClick={(e) => open({ kind: 'add', as: 'deadline', count: milestones.length }, e.currentTarget)}>Add deadline</Button>
      {/* owner request 2026-12-22: the move button sits on the row of the Add buttons */}
      {moves.length > 0 ? (
        <Tooltip text={moveAllLabel}>
          <Button disabled={moving || plan.isFetching} testId="project-milestones-move-all" aria-label={moveAllLabel} onClick={() => void runMoves(moves)}>
            <PinIcon />{moves.length > 1 ? <span aria-hidden="true"> All</span> : null}
          </Button>
        </Tooltip>
      ) : null}
    </p>
  ) : null;

  return (
    <Section id="project-section-milestones" title="Milestones" testId="project-section-milestones" aside={add}>
      {status.error ? <p role="alert" className="field-error" data-testid="project-milestones-status-error">{status.error}</p> : null}
      {canWrite ? <MilestoneDialogs state={dialog} projectId={bundle.project.id} milestones={milestones} rows={bundle.milestones} event={event} dates={dates} onClose={() => setDialog(null)} /> : null}
      {canWrite && followUps ? <FollowUpDialog item={followUps.item} found={followUps.found} projectId={bundle.project.id} live={liveItem ? itemOf(liveItem) : null} onClose={() => setFollowUps(null)} /> : null}
      {all.length === 0 ? (
        <EmptyState area="project-milestones" title="No milestones yet" />
      ) : (
        <>
          {moveError ? <p role="alert" className="field-error" data-testid="project-milestones-move-error">{moveError}</p> : null}
          <DataTable columns={columns} rows={milestones} rowKey={(m) => m.id} caption="Milestones" testId="project-milestones-table" rowTestId={(m) => `project-milestone-${m.number}`} rowId={(m) => pageRowId('milestone', m.id)} regionLabel="Milestones table" />
          {deadlines.length > 0 ? (
            <>
              <h3 className="project-subtitle">Deadlines</h3>
              <DataTable columns={deadlineColumns} rows={deadlines} rowKey={(m) => m.id} caption="Deadlines" testId="project-deadlines-table" rowTestId={(m) => `project-deadline-${m.id}`} rowId={(m) => pageRowId('deadline', m.id)} regionLabel="Deadlines table" />
            </>
          ) : null}
        </>
      )}
    </Section>
  );
}

// ---- Waits (OWN-D25) -----------------------------------------------------------------------------------------------------

/**
 * A wait is a pause: its allocated people do no work on its days. The table is a read; for the owner and a planner (`canWriteWaits`) the
 * section adds Add wait and, on each row, Edit and Delete (OWN-D26). Anyone else sees the section as a plain read.
 */
export function WaitsSection({ bundle, event }: { bundle: ProjectBundle; event: boolean }) {
  const session = useSession();
  const canWrite = canWriteWaits(session.data);
  const dates = useEntryDates();
  const [dialog, setDialog] = useState<WaitDialogState | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const addButton = useRef<HTMLButtonElement | null>(null);
  // after a dialog closes, focus goes back to the control that opened it; a deleted row has no control left, so it goes to Add wait
  const wasOpen = useRef(false);
  useEffect(() => {
    if (dialog !== null) { wasOpen.current = true; return; }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const target = opener.current?.isConnected ? opener.current : addButton.current;
    target?.focus();
  }, [dialog]);
  if (event) return null; // only a work project holds waits
  const waits = waitRows(bundle.waits);
  const summary = waitSummary(waits);
  const open = (state: WaitDialogState, trigger: HTMLElement) => { opener.current = trigger; setDialog(state); };
  const columns: Column<Wait>[] = [
    { key: 'name', header: 'Name', render: (wait) => <span className="name-cell" data-testid={`project-wait-${wait.id}-name`}><span className="name-cell-text">{wait.name}</span></span>, title: (wait) => waitLabel(wait) },
    { key: 'start', header: 'Start', render: (wait) => <span data-testid={`project-wait-${wait.id}-start`}>{formatDate(wait.firstDay)}</span> },
    { key: 'days', header: 'Working days', render: (wait) => <span data-testid={`project-wait-${wait.id}-days`}>{wait.days}</span> },
    { key: 'end', header: 'End', render: (wait) => <span data-testid={`project-wait-${wait.id}-end`}>{formatDate(wait.endDate)}</span> },
  ];
  if (canWrite) {
    columns.push({
      key: 'actions',
      header: 'Actions',
      render: (wait) => (
        <span className="row-actions">
          <Button size="sm" aria-label={`Edit wait ${wait.name}`} testId={`project-wait-${wait.id}-edit`} onClick={(event) => open({ kind: 'edit', wait }, event.currentTarget)}>Edit</Button>
          <Button size="sm" variant="danger" aria-label={`Delete wait ${wait.name}`} testId={`project-wait-${wait.id}-delete`} onClick={(event) => open({ kind: 'delete', wait }, event.currentTarget)}>Delete</Button>
        </span>
      ),
    });
  }
  const add = canWrite ? (
    <p className="project-section-bar">
      <Button ref={addButton} variant="primary" testId="project-wait-add" onClick={(event) => open({ kind: 'add' }, event.currentTarget)}>Add wait</Button>
    </p>
  ) : null;
  return (
    <Section id="project-section-waits" title="Waits" testId="project-section-waits" aside={add}>
      {waits.length === 0 ? <EmptyState area="project-waits" title="No waits" /> : (
        <>
          <p className="project-summary" data-testid="project-waits-summary">{summary}<span className="muted"> The people allocated do no work during a wait; a wait does not move milestones or deadlines</span></p>
          <DataTable
            columns={columns}
            rows={waits}
            rowKey={(wait) => wait.id}
            caption="Waits"
            testId="project-waits-table"
            rowTestId={(wait) => `project-wait-${wait.id}`}
            rowId={(wait) => pageRowId('wait', wait.id)}
            regionLabel="Waits table"
          />
        </>
      )}
      {canWrite ? <WaitDialogs state={dialog} projectId={bundle.project.id} rows={bundle.waits} dates={dates} onClose={() => setDialog(null)} /> : null}
    </Section>
  );
}

// ---- Plan tasks ----------------------------------------------------------------------------------------------------------

export function TasksSection({ bundle, sizing, units, jira, event }: { bundle: ProjectBundle; sizing: UseQueryResult<Sizing>; units: UnitContext; jira: string | null; event: boolean }) {
  const [grouped, setGrouped] = useState(true);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const groups = taskGroups(bundle.tasks, bundle.milestones);
  const jiraUrl = event ? null : jiraSearchUrl(jira, bundle.tasks); // OWN-D21
  const milestoneOf = new Map(bundle.milestones.map((m) => [m.id, m] as const));
  // R2-PAGE step 4: add, edit, delete and the status menu, for the owner and a planner; an event has no tasks, so no control either
  const session = useSession();
  const canWrite = canWriteWaits(session.data) && !event;
  const [dialog, setDialog] = useState<TaskDialogState | null>(null);
  const addButton = useRef<HTMLButtonElement | null>(null);
  const remember = useOpenerFocus(dialog !== null, addButton);
  const open = (state: TaskDialogState, trigger: HTMLElement) => { remember(trigger); setDialog(state); };
  const status = useQuickWrite(quickFailure('task'));
  const asks = useTaskStatusAsk(bundle, sizing);
  const rememberPill = useOpenerFocus(asks.ask !== null, addButton);
  const dates = useEntryDates();
  // R4-PASTE (OWN-D153): several tasks from text, on a project that is still planned (not closed)
  const canPaste = canWrite && (PLAN_LIFECYCLES as readonly string[]).includes(bundle.project.lifecycle);
  const [pasting, setPasting] = useState(false);
  const pasteButton = useRef<HTMLButtonElement | null>(null);
  const rememberPaste = useOpenerFocus(pasting, pasteButton);
  const columns: Column<Task>[] = [
    { key: 'name', header: 'Name', render: (task) => <span className="name-cell" data-testid={`project-task-${task.id}-name`}><span className="name-cell-text">{task.name}</span>{' '}<TaskRefs refs={task.externalRefs} jira={jira} testId={`project-task-${task.id}-ref`} /></span>, title: (task) => task.name },
    {
      key: 'days',
      header: 'Days',
      numeric: true,
      render: (task) => (task.effortDays === null
        ? <span data-testid={`project-task-${task.id}-days`}><Dash /> <Chip variant="warn">Unsized: counts 0 days</Chip></span>
        : <span data-testid={`project-task-${task.id}-days`}>{effort(task.effortDays, units)}</span>),
    },
    {
      key: 'status',
      header: 'Status',
      render: (task) => (
        <span data-testid={`project-task-${task.id}-status`}>
          {canWrite ? (
            <StatusMenu
              label={`Status of task ${task.name}`}
              value={task.status}
              options={TASK_STATUS}
              busy={status.isBusy(task.id)}
              testId={`project-task-status-${task.id}`}
              onChange={(next) => {
                const pill = document.activeElement; // the menu has put the focus back on its pill
                void status.run(task.id, async () => {
                  if (!taskStatusUnsettled(task, next) && !await asks.clear(task, next, () => { if (pill instanceof HTMLElement) rememberPill(pill); })) return null;
                  const written = await setTaskStatus(task, next);
                  asks.saved(task, next);
                  return written;
                }, taskStatusSaid(task, next));
              }}
            >
              <StatusPill kind={task.status} />
            </StatusMenu>
          ) : <StatusPill kind={task.status} />}
        </span>
      ),
    },
    { key: 'milestone', header: 'Milestone', render: (task) => <span data-testid={`project-task-${task.id}-milestone`}>{task.milestoneId === null ? <Dash /> : milestoneLabel(milestoneOf.get(task.milestoneId))}</span> },
  ];
  if (canWrite) {
    columns.push({
      key: 'actions',
      header: 'Actions',
      render: (task) => (
        <span className="row-actions">
          <Button size="sm" aria-label={`Edit task ${task.name}`} testId={`project-task-edit-${task.id}`} onClick={(e) => open({ kind: 'edit', task }, e.currentTarget)}>Edit</Button>
          <Button size="sm" variant="danger" aria-label={`Delete task ${task.name}`} testId={`project-task-delete-${task.id}`} onClick={(e) => open({ kind: 'delete', task }, e.currentTarget)}>Delete</Button>
        </span>
      ),
    });
  }
  const add = canWrite ? (
    <p className="project-section-bar">
      {canPaste ? <Button ref={pasteButton} testId="project-task-paste" onClick={(e) => { rememberPaste(e.currentTarget); setPasting(true); }}>Paste tasks…</Button> : null}
      <Button ref={addButton} variant="primary" testId="project-task-add" onClick={(e) => open({ kind: 'add' }, e.currentTarget)}>Add task</Button>
    </p>
  ) : null;
  return (
    <Section id="project-section-tasks" title="Plan tasks" testId="project-section-tasks" aside={add}>
      {status.error ? <p role="alert" className="field-error" data-testid="project-tasks-status-error">{status.error}</p> : null}
      {canWrite ? <TaskDialogs state={dialog} projectId={bundle.project.id} rows={bundle.tasks} milestones={bundle.milestones} units={units} dates={dates} onClose={() => setDialog(null)} /> : null}
      {asks.ask ? <TaskStatusDialog ask={asks.ask} projectId={bundle.project.id} rows={bundle.tasks} onSaved={asks.saved} onClose={asks.close} /> : null}
      {canPaste && pasting ? <PasteDialog bundle={bundle} units={units} today={dates.today} onClose={() => setPasting(false)} /> : null}
      {event ? (
        <EmptyState area="project-tasks" title="An event has no tasks" />
      ) : (
        <Needs area="tasks" queries={[sizing]}>
          {() => (
            bundle.tasks.length === 0 ? <EmptyState area="project-tasks" title="No tasks yet" /> : (
              <>
                {sizing.data ? (
                  <p className="project-summary" data-testid="project-tasks-summary">
                    {taskSummary(sizing.data, units)}
                    {sizing.data.taskSum !== null ? <span className="muted"> The project&apos;s Scope is the sum of these days</span> : null}
                  </p>
                ) : null}
                <div className="project-tasks-bar">
                  {jiraUrl ? (
                    <a className="btn btn-secondary btn-sm" href={jiraUrl} target="_blank" rel="noopener noreferrer nofollow" aria-label="Open in Jira (opens in a new tab)" data-testid="project-tasks-jira">
                      <span>Open in Jira</span>
                      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                        <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
                      </svg>
                    </a>
                  ) : null}
                  <label className="project-check">
                    <input type="checkbox" data-testid="project-tasks-group" checked={grouped} onChange={(event) => setGrouped(event.target.checked)} />
                    <span>Group by milestone</span>
                  </label>
                  {canWrite ? <span role="status" className="muted project-tasks-asking" data-testid="project-tasks-asking">{asks.slow === null ? '' : asks.slow === 'limited' ? LIMITED_TEXT : 'Working out whether an End date moves…'}</span> : null}
                </div>
                <DataTable
                  columns={columns}
                  rows={bundle.tasks}
                  rowKey={(task) => task.id}
                  caption="Plan tasks"
                  testId="project-tasks-table"
                  rowTestId={(task) => `project-task-${task.id}`}
                  rowId={(task) => pageRowId('task', task.id)}
                  regionLabel="Plan tasks table"
                  {...(grouped ? {
                    grouping: {
                      of: groups.of,
                      order: groups.order,
                      heading: (key: string, count: number) => <span>{key} · {count} {count === 1 ? 'task' : 'tasks'}</span>,
                      collapsed,
                      onToggle: (key: string) => setCollapsed((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; }),
                      testId: (key: string) => `project-tasks-group-${key.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`,
                    },
                  } : {})}
                />
              </>
            )
          )}
        </Needs>
      )}
    </Section>
  );
}

// ---- Assignments (People) ------------------------------------------------------------------------------------------------

export function PeopleSection({ bundle, sizing }: { bundle: ProjectBundle; sizing: UseQueryResult<Sizing> }) {
  // R2-PAGE step 5: add a person, edit the allocation and the role in place, remove; for the owner and a planner
  const session = useSession();
  const canWrite = canWriteWaits(session.data);
  const [dialog, setDialog] = useState<PeopleDialogState | null>(null);
  const addButton = useRef<HTMLButtonElement | null>(null);
  const remember = useOpenerFocus(dialog !== null, addButton);
  const open = (state: PeopleDialogState, trigger: HTMLElement) => { remember(trigger); setDialog(state); };
  const projectId = bundle.project.id;
  // R4-HANDOVER (OWN-D156): on a project that is still planned (not closed)
  const canHandOver = canWrite && (PLAN_LIFECYCLES as readonly string[]).includes(bundle.project.lifecycle);
  const add = canWrite ? (
    <p className="project-section-bar">
      <Button ref={addButton} variant="primary" testId="project-assignment-add" onClick={(e) => open({ kind: 'add' }, e.currentTarget)}>Add person</Button>
    </p>
  ) : null;
  return (
    <Section id="project-section-people" title="Assignments" testId="project-section-people" aside={add}>
      {canWrite ? <PeopleDialogs state={dialog} projectId={projectId} assignments={bundle.assignments} dependencies={bundle.dependencies} canHandOver={canHandOver} onClose={() => setDialog(null)} say={sayLoad} /> : null}
      <Needs area="people" queries={[sizing]}>
        {() => {
          const footer = sizing.data ? footerText(sizing.data) : null;
          if (bundle.assignments.length === 0) {
            return (
              <>
                <EmptyState area="project-people" title="No one is assigned yet" />
                {footer ? <p className="project-footer" data-testid="project-people-footer">{footer}</p> : null}
              </>
            );
          }
          const figures = new Map((sizing.data?.assignments ?? []).map((row) => [row.assignmentId, personLine(row, bundle.people)] as const));
          const allocation = (a: Assignment): ReactNode => (a.allocationPercent === null ? <Chip variant="warn">No allocation</Chip> : `${a.allocationPercent}%`);
          const columns: Column<Assignment>[] = [
            { key: 'person', header: 'Person', render: (a) => <span data-testid={`project-assignment-${a.id}-person`}>{ownerName(bundle, a.personId)}{figures.get(a.id)?.stakeholder ? <> <Chip>Stakeholder</Chip></> : null}</span> }, // OWN-D122
            {
              key: 'role',
              header: 'Role',
              render: (a) => (canWrite ? (
                <InlineEdit<string | null>
                  name={`role-${a.id}`}
                  label={`role of ${ownerName(bundle, a.personId)}`}
                  testId={`project-assignment-role-${a.id}`}
                  display={a.role ?? <span className="muted">No role</span>}
                  initial={a.role ?? ''}
                  parse={parseRole}
                  same={(value) => value === a.role}
                  save={(value) => updateAssignment(a, { role: value })}
                  failure={(error) => cellFailure(error, 'role')}
                  currentText={(current) => currentCellText('role', current)}
                  keepMine // OWN-D126 (UI-171, S04-5)
                />
              ) : a.role ?? <Dash />),
            },
            {
              key: 'allocation',
              header: 'Allocation %',
              numeric: true,
              render: (a) => (
                <span data-testid={`project-assignment-${a.id}-allocation`}>
                  {canWrite ? (
                    <AllocationEdit
                      assignment={a}
                      label={`allocation of ${ownerName(bundle, a.personId)}`}
                      testId={`project-assignment-allocation-${a.id}`}
                      display={allocation(a)}
                      projectId={projectId}
                      say={sayLoad}
                    />
                  ) : allocation(a)}
                </span>
              ),
            },
            { key: 'availability', header: 'Capacity', // OWN-D46: the screens say Capacity; the data and the API say capacity too
              render: (a) => <span data-testid={`project-assignment-${a.id}-availability`}>{figures.get(a.id)?.availability ?? DASH}</span> },
            { key: 'contribution', header: 'Contribution', numeric: true, render: (a) => <span data-testid={`project-assignment-${a.id}-contribution`}>{figures.get(a.id)?.contribution ?? DASH}</span> },
          ];
          if (canWrite) {
            columns.push({
              key: 'actions',
              header: 'Actions',
              render: (a) => (
                <span className="row-actions">
                  {/* OWN-D82: the same two fields as the cells edited in place */}
                  <Button size="sm" aria-label={`Edit ${ownerName(bundle, a.personId)} on the project`} testId={`project-assignment-edit-${a.id}`} onClick={(e) => open({ kind: 'edit', assignment: a, name: ownerName(bundle, a.personId) }, e.currentTarget)}>Edit</Button>
                  {canHandOver ? <Button size="sm" aria-label={`Hand over the work of ${ownerName(bundle, a.personId)} on the project`} testId={`project-assignment-handover-${a.id}`} onClick={(e) => open({ kind: 'handover', assignment: a, name: ownerName(bundle, a.personId) }, e.currentTarget)}>Hand over…</Button> : null}
                  <Button size="sm" variant="danger" aria-label={`Remove ${ownerName(bundle, a.personId)} from the project`} testId={`project-assignment-delete-${a.id}`} onClick={(e) => open({ kind: 'delete', assignment: a, name: ownerName(bundle, a.personId) }, e.currentTarget)}>Remove</Button>
                </span>
              ),
            });
          }
          return (
            <EditGroup>
              <DataTable columns={columns} rows={bundle.assignments} rowKey={(a) => a.id} caption="Assignments" testId="project-people-table" rowTestId={(a) => `project-assignment-${a.id}`} regionLabel="Assignments table" />
              {footer ? <p className="project-footer" data-testid="project-people-footer">{footer}</p> : null}
            </EditGroup>
          );
        }}
      </Needs>
    </Section>
  );
}

// ---- Dependencies --------------------------------------------------------------------------------------------------------

export function DependenciesSection({ bundle, tracker }: { bundle: ProjectBundle; tracker: UseQueryResult<TrackerData> }) {
  const targetIds = [...new Set(bundle.dependencies.flatMap((d) => (d.target && !d.target.archived ? [d.target.projectId] : [])))]; // OWN-D148: an archived target is not asked for
  const targets = useTargetProjects(targetIds);
  const byTarget = new Map(targetIds.map((id, index) => [id, targets[index]] as const));
  const rows = new Map<string, { row: TrackerRow; state: string }>();
  for (const group of tracker.data?.groups ?? []) for (const row of group.rows) rows.set(row.dependencyId, { row, state: group.state });
  const milestoneOf = new Map(bundle.milestones.map((m) => [m.id, m] as const));
  // R2-PAGE step 6: add, edit and resolve, for the owner and a planner
  const session = useSession();
  const canWrite = canWriteWaits(session.data);
  const dates = useEntryDates();
  const [dialog, setDialog] = useState<DependencyDialogState | null>(null);
  const addButton = useRef<HTMLButtonElement | null>(null);
  const remember = useOpenerFocus(dialog !== null, addButton);
  const open = (state: DependencyDialogState, trigger: HTMLElement) => { remember(trigger); setDialog(state); };
  // OWN-D113: the status menu. Resolved asks for its date in the Resolve dialog; every other status is one write
  const status = useQuickWrite(quickFailure('dependency'));
  const chooseStatus = (d: Dependency, next: Dependency['status']) => {
    if (next === 'resolved') { open({ kind: 'resolve', dependency: d }, document.activeElement as HTMLElement); return; } // the menu has put the focus back on its button
    void status.run(d.id, async () => {
      const written = await setDependencyStatus(d, next);
      const removed = dateRemovedText(d, next);
      return removed === null ? written : { ...written, said: removed, toastId: 'toast-dependency' };
    }, `Dependency "${d.title}" is now ${labelOf('dependency.status', next)}.`);
  };

  const targetCell = (d: Dependency): ReactNode => {
    if (!d.target) return <Dash />;
    if (d.target.archived) return <span data-testid={`project-dependency-${d.id}-target`}>Archived project</span>; // OWN-D148
    const query = byTarget.get(d.target.projectId);
    if (!query || query.isPending) return <span className="muted">Loading…</span>;
    if (query.isError && query.data === undefined) return <span className="muted">Could not load</span>;
    const found = query.data;
    if (!found) return <span data-testid={`project-dependency-${d.id}-target`}>Restricted project</span>;
    const milestone = d.target.milestoneId ? found.milestones.find((m) => m.id === d.target?.milestoneId) : undefined;
    return (
      <span data-testid={`project-dependency-${d.id}-target`}>
        {/* UC-46: a dependency on a milestone of another project opens that milestone's row */}
        <Link to={milestone ? projectRowHref(found.key, milestone.kind === 'deadline' ? 'deadline' : 'milestone', milestone.id) : `/projects/${found.key}`}>{found.title}</Link>
        {milestone ? `, ${milestoneLabel(milestone)}` : ''}
      </span>
    );
  };

  const columns: Column<Dependency>[] = [
    { key: 'title', header: 'Depends on', render: (d) => <span data-testid={`project-dependency-${d.id}-title`}>{d.title}</span>, title: (d) => d.title },
    { key: 'type', header: 'Type', render: (d) => labelOf('dependency.type', d.type) },
    { key: 'target', header: 'Target', render: targetCell },
    { key: 'milestone', header: 'Needed for milestone', render: (d) => (d.milestoneId === null ? <Dash /> : milestoneLabel(milestoneOf.get(d.milestoneId))) },
    { key: 'owner', header: 'Owner', render: (d) => { const text = d.ownerId !== null ? ownerName(bundle, d.ownerId) : d.ownerText ?? rows.get(d.id)?.row.owner ?? ''; return text ? text : <Dash />; } },
    {
      key: 'need',
      header: 'Needed by',
      render: (d) => {
        const need = neededBy(d, rows.get(d.id)?.row, d.milestoneId === null ? undefined : milestoneOf.get(d.milestoneId));
        return (
          <span data-testid={`project-dependency-${d.id}-need`}>
            {need === null ? <Dash /> : sourcedDate(need.date, need.calculated)}
            {need !== null && need.source ? <span className="muted"> ({need.source})</span> : null}
            {d.whenNote ? <span className="muted"> {d.whenNote}</span> : null}
          </span>
        );
      },
    },
    { key: 'state', header: 'State', render: (d) => <span data-testid={`project-dependency-${d.id}-state`}>{TRACKER_STATE[rows.get(d.id)?.state ?? ''] ?? DASH}</span> },
    {
      key: 'status',
      header: 'Status',
      render: (d) => (
        <span data-testid={`project-dependency-${d.id}-status`}>
          {canWrite ? (
            <StatusMenu
              label={`Status of dependency ${d.title}`}
              value={d.status}
              options={DEPENDENCY_STATUS}
              busy={status.isBusy(d.id)}
              testId={`project-dependency-status-${d.id}`}
              onChange={(next) => chooseStatus(d, next)}
            >
              {labelOf('dependency.status', d.status)}
            </StatusMenu>
          ) : labelOf('dependency.status', d.status)}
        </span>
      ),
    },
    { key: 'resolved', header: 'Resolved on', render: (d) => (d.resolvedOn === null ? <Dash /> : formatDate(d.resolvedOn)) },
    {
      key: 'notes',
      header: 'Notes',
      render: (d) => {
        const found = rows.get(d.id)?.row;
        const derived = [...(found?.notes ?? []), ...(found?.close ? [found.close] : [])].map(serverText);
        return (
          <>
            {derived.map((text) => <p key={text} className="project-derived-note" data-testid={`project-dependency-${d.id}-note`}>{text}</p>)}
          </>
        );
      },
    },
  ];
  if (canWrite) {
    columns.push({
      key: 'actions',
      header: 'Actions',
      render: (d) => (
        <span className="row-actions">
          <Button size="sm" aria-label={`Edit dependency ${d.title}`} testId={`project-dependency-edit-${d.id}`} onClick={(e) => open({ kind: 'edit', dependency: d }, e.currentTarget)}>Edit</Button>
          {canResolve(d) ? <Button size="sm" aria-label={`Resolve dependency ${d.title}`} testId={`project-dependency-resolve-${d.id}`} onClick={(e) => open({ kind: 'resolve', dependency: d }, e.currentTarget)}>Resolve</Button> : null}
          <Button size="sm" variant="danger" aria-label={`Delete dependency ${d.title}`} testId={`project-dependency-delete-${d.id}`} onClick={(e) => open({ kind: 'delete', dependency: d }, e.currentTarget)}>Delete</Button>
        </span>
      ),
    });
  }
  const add = canWrite ? (
    <p className="project-section-bar">
      <Button ref={addButton} variant="primary" testId="project-dependency-add" onClick={(e) => open({ kind: 'add' }, e.currentTarget)}>Add dependency</Button>
    </p>
  ) : null;
  return (
    <Section id="project-section-dependencies" title="Dependencies" testId="project-section-dependencies" aside={add}>
      {status.error ? <p role="alert" className="field-error" data-testid="project-dependencies-status-error">{status.error}</p> : null}
      {canWrite ? <DependencyDialogs state={dialog} projectId={bundle.project.id} rows={bundle.dependencies} milestones={bundle.milestones} dates={dates} onClose={() => setDialog(null)} /> : null}
      <Needs area="dependencies" queries={[tracker]}>
        {() => (bundle.dependencies.length === 0
          ? <EmptyState area="project-dependencies" title="No dependencies yet" />
          : <div className="project-dependencies"><DataTable columns={columns} rows={bundle.dependencies} rowKey={(d) => d.id} caption="Dependencies" testId="project-dependencies-table" rowTestId={(d) => `project-dependency-${d.id}`} rowId={(d) => pageRowId('dependency', d.id)} regionLabel="Dependencies table" /></div>)}
      </Needs>
    </Section>
  );
}

// ---- Schedule notes ------------------------------------------------------------------------------------------------------

export function NotesSection({ bundle, plan }: { bundle: ProjectBundle; plan: UseQueryResult<PlanProject> }) {
  const milestoneOf = new Map(bundle.milestones.map((m) => [m.id, m] as const));
  return (
    <Section id="project-schedule-notes" title="Schedule notes" testId="project-schedule-notes">
      <Needs area="schedule-notes" queries={[plan]}>
        {() => {
          const notRanked = !PLAN_LIFECYCLES.includes(bundle.project.lifecycle); // OWN-D22: a closed project is not in the plan; an unranked one is
          const notes: ScheduleNoteRow[] = notRanked ? [] : projectNotes(plan.data?.scheduleNotes ?? [], bundle.project.id);
          if (notRanked) return <EmptyState area="schedule-notes" title="Not in the plan: no schedule notes" />;
          if (notes.length === 0) return <EmptyState area="schedule-notes" title="No schedule notes" />;
          const columns: Column<ScheduleNoteRow>[] = [
            { key: 'text', header: 'Note', render: (n) => <span data-testid={`project-schedule-note-${n.code.replace(/\./g, '-')}`}>{serverText(n.text)}</span>, title: (n) => serverText(n.text) },
            { key: 'milestone', header: 'Milestone', render: (n) => (n.milestoneId === null ? <Dash /> : milestoneLabel(milestoneOf.get(n.milestoneId))) },
          ];
          return <DataTable columns={columns} rows={notes} rowKey={(n) => n.key} caption="Schedule notes" testId="project-schedule-notes-table" rowTestId={(n) => `project-schedule-row-${n.key.replace(/[^A-Za-z0-9_]+/g, '-')}`} regionLabel="Schedule notes table" />;
        }}
      </Needs>
    </Section>
  );
}

// ---- Dated items (UI-927) ------------------------------------------------------------------------------------------------

export function DatedItemsSection({ bundle, plan }: { bundle: ProjectBundle; plan: UseQueryResult<PlanProject> }) {
  return (
    <Section id="project-dated-items" title="Dated items" testId="project-dated-items">
      <Needs area="dated-items" queries={[plan]}>
        {() => {
          const rows = datedRows(plan.data?.datedItems ?? [], bundle.dependencies, [bundle.project.planTitle, bundle.project.title]);
          if (rows.length === 0) return <EmptyState area="project-dated-items" title={!PLAN_LIFECYCLES.includes(bundle.project.lifecycle) ? 'Not in the plan: no dated items' : 'No dated items'} />;
          const columns: Column<DatedRow>[] = [
            { key: 'type', header: 'Type', render: (r) => <span data-testid={`project-dated-type-${r.key}`}>{r.type}</span> },
            { key: 'when', header: 'Date', render: (r) => <span className="num" data-testid={`project-dated-when-${r.key}`}>{r.when}</span> },
            { key: 'label', header: 'Item', render: (r) => <span data-testid={`project-dated-label-${r.key}`}>{r.label}</span>, title: (r) => r.label },
            { key: 'detail', header: 'Detail', render: (r) => (r.detail ? r.detail : <Dash />), title: (r) => r.detail ?? '' },
            { key: 'source', header: 'Source', render: (r) => r.source },
          ];
          return <DataTable columns={columns} rows={rows} rowKey={(r) => r.key} caption="Dated items" testId="project-dated-items-table" rowTestId={(r) => `project-dated-row-${r.key}`} regionLabel="Dated items table" />;
        }}
      </Needs>
    </Section>
  );
}
