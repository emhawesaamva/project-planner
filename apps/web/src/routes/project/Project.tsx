// R1-PAGE: the project page at `/projects/:key` (UI 4.4): one page of sections in the wiki page's order behind the Scope / People / End date
// panel. R2-PAGE (OWN-D57): for the owner and a planner the header facts are edited in place (title, summary, start date, Scope, remaining
// days, Epic, goals, group, health, health note, tags), one `projects.update` per field; everyone else reads the header as text and chips.
// OWN-D67: an event's finish date is edited in place beside its start, and the page asks before it is left with an edit that is not saved.
// OWN-D84: for the owner and a planner the status pill opens a dialog that explains each status (`StatusDialog.tsx`); OWN-D115: from
// there the status or the closure is changed in the dialogs of the Projects screen (`StatusChange.tsx`).
// Never here: a change of the type, the key, the rank, delete and Undo (R2-PROJECTS, R3-UNDO). Not built: the tab bar, Pin and the ⋯ menu
// (R3-COMFORT), the explain buttons (withdrawn with R3-EXPLAIN, OWN-D138), the mini load strip (UI-392), attachments and the closure block (UI-343). The Scope and End
// date drawer's and the finish-by drawer's (R3-ASSIST) host is `drawers.tsx`.
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router';
import type { UseQueryResult } from '@tanstack/react-query';
import { Button, Chip, ErrorState, LoadingState, Markdown, NotFoundState, PageTitle, StatusPill, Tooltip, labelOf } from '../../components/index.ts';
import { useGoalOptions, useGroupOptions, useSession, useSettings, useToday } from '../../api/queries.ts';
import { EditGroup, LockedValue, SaveTurns, UnsavedGuard, useOpenerFocus } from '../../components/entry/index.ts';
import { ApiError } from '../../api/errors.ts';
import { formatDate } from '../../dates.ts';
import { usePrefs } from '../../shell/prefs.ts';
import { goalSeries } from '../../styles/tokens.ts';
import { Panel } from './Panel.tsx';
import { BriefSection, DatedItemsSection, DependenciesSection, MilestonesSection, NotesSection, PeopleSection, TasksSection, WaitsSection, refChips } from './Sections.tsx';
import { ProjectDrawerHost, useProjectDrawer } from './drawers.tsx';
import { FINISH_BY_OPENER_ID } from './FinishByDrawer.tsx';
import { SIZE_OPENER_ID } from './SizeDrawer.tsx';
import { Behind } from './Behind.tsx';
import { useIsArchived, useProject, useProjectPlan, useProjectSizing, useProjectTracker } from './queries.ts';
import type { ProjectBundle } from './queries.ts';
import { ProjectEdit, useFieldContext } from './ProjectEdit.tsx';
import { sizeFromTasks, sizeLockText } from './projectFields.ts';
import { ClosureDialog, StatusChangeDialog } from './StatusChange.tsx';
import { StatusDialog } from './StatusDialog.tsx';
import type { Status } from './statusInfo.ts';
import { canWriteWaits } from './waitForm.ts';
import { DuplicateDialog } from '../fluent/DuplicateDialog.tsx';
import { ShiftDialog } from '../fluent/ShiftDialog.tsx';
import { SplitDialog } from '../split/SplitDialog.tsx';
import { DASH, LIFECYCLE_PILL, PLAN_LIFECYCLES, canonicalProjectHref, deadlineChipText, effort, headerEnd, headerScope, jumpToRow, projectNotes, rowHashTarget } from './project.ts';
import { workIsOver } from '../workIsOver.ts';
import type { Sizing, UnitContext } from './project.ts';
import './project.css';

/** OWN-D84, OWN-D115: the status dialog that is open: the explanation, the confirmation of a chosen status, or the closure. */
type StatusStep = { kind: 'explain' } | { kind: 'change'; to: Status } | { kind: 'closure' };

/** R3-FLUENT (UI-707, UI-708), R4-SPLIT (UI-710): what is done to the project as a whole. A closed project has no Shift and no Split: its dates are what happened. */
function Actions({ bundle, units }: { bundle: ProjectBundle; units: UnitContext }) {
  const { project } = bundle;
  const [open, setOpen] = useState<'shift' | 'copy' | 'split' | null>(null);
  const planned = (PLAN_LIFECYCLES as readonly string[]).includes(project.lifecycle);
  const none = useRef<HTMLElement>(null); // the buttons stay on the page
  const openedBy = useOpenerFocus(open !== null, none);
  const close = () => setOpen(null);
  return (
    <div className="row-actions project-actions">
      {planned ? <Button size="sm" testId="project-button-shift" onClick={(event) => { openedBy(event.currentTarget); setOpen('shift'); }}>Shift dates…</Button> : null}
      <Button size="sm" testId="project-button-duplicate" onClick={(event) => { openedBy(event.currentTarget); setOpen('copy'); }}>Duplicate…</Button>
      {open === 'shift' ? <ShiftDialog projects={[project]} onClose={close} /> : null}
      {/* R4-SPLIT (OWN-D157): a work project that is still planned. An event has no tasks and no calculated End date, and a closed project is what happened. */}
      {planned && project.type === 'work' ? <Button size="sm" testId="project-button-split" onClick={(event) => { openedBy(event.currentTarget); setOpen('split'); }}>Split…</Button> : null}
      {open === 'copy' ? <DuplicateDialog source={bundle} onClose={close} /> : null}
      {open === 'split' ? <SplitDialog source={bundle} units={units} onClose={close} /> : null}
    </div>
  );
}

/** One labelled fact of the summary card: the label above, the value below. `main` marks the key figures (larger text); `wide` takes two columns. */
function Field({ name, label, children, id, testId, main, wide }: { name: string; label: string; children: ReactNode; id?: string; testId?: string; main?: boolean; wide?: boolean }) {
  return (
    <div className={`project-field${main ? ' project-field-main' : ''}${wide ? ' project-field-wide' : ''}`} id={id} tabIndex={id ? -1 : undefined} data-testid={testId ?? `project-header-${name}`}>
      <dt className="project-field-label">{label}</dt>
      <dd className="project-field-value">{children}</dd>
    </div>
  );
}

function Header({ bundle, sizing, units, jira }: { bundle: ProjectBundle; sizing: UseQueryResult<Sizing>; units: UnitContext; jira: string | null }) {
  const { project } = bundle;
  const goals = useGoalOptions();
  const groups = useGroupOptions();
  const session = useSession();
  const context = useFieldContext(units);
  const today = useToday();
  // R2-PAGE: the owner and a planner edit the facts in place (the rule of the Waits form); everyone else reads the header as it was
  const canWrite = canWriteWaits(session.data);
  const [step, setStep] = useState<StatusStep | null>(null);
  const closeStatus = () => setStep(null);
  const noFallback = useRef<HTMLElement>(null); // the pill stays on the page
  const openedBy = useOpenerFocus(step !== null, noFallback);
  const goalList = [...(goals.data ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
  const group = groups.data?.find((g) => g.id === project.groupId);
  const event = project.type === 'event';
  const figures = sizing.data ? headerScope(sizing.data, units) : null;
  const end = sizing.data ? headerEnd(sizing.data) : null;
  const deadlines = bundle.milestones.filter((m) => m.kind === 'deadline').length;
  const deadline = sizing.data ? deadlineChipText(sizing.data.schedule, deadlines) : null;
  // OWN-D50: while any task has days, Scope and remaining days come from the tasks and cannot be entered
  const fromTasks = event ? null : sizeFromTasks(bundle.tasks);
  // OWN-D161: a Scope just saved is shown as it was saved, also while the figures that follow from it wait for their turn
  const saved = fromTasks === null && project.sizeDays !== null && sizing.data !== undefined && sizing.data.projectVersion < project.version;
  const scope = figures && saved && project.sizeDays !== null ? { text: effort(project.sizeDays, units), band: null } : figures;
  const edit = (field: Parameters<typeof ProjectEdit>[0]['field'], display: ReactNode, affordance: 'value' | 'text' = 'value'): ReactNode => (
    canWrite ? <ProjectEdit field={field} project={project} context={context} display={display} affordance={affordance} items={bundle} /> : display
  );
  const startText = project.startDate ? formatDate(project.startDate) : 'no start date';
  const goalChips = project.goalIds.length === 0 ? <Chip>No goal</Chip> : project.goalIds.map((id) => {
    const rank = goalList.findIndex((goal) => goal.id === id);
    return <Chip key={id} variant="goal" dotColor={goalSeries(rank < 0 ? null : rank).colorVar}>{goalList[rank]?.name ?? id}</Chip>;
  });
  return (
    <header className="project-header" data-testid="project-header">
      <nav aria-label="Breadcrumb" className="crumbs"><Link to="/projects">Projects</Link> › {project.title}</nav>
      <EditGroup>
        {/* the heading keeps the plain title (the tab title and the route announcement are read from it, UC-39); a click on it opens the title's editor (OWN-D137) */}
        <div className="project-title-row">
          {edit('title', <PageTitle testId="project-header-title">{project.title}</PageTitle>, 'text')}
        </div>
        {canWrite ? <Actions bundle={bundle} units={units} /> : null}
        {/* The summary card: the key figures first (status, health, dates, scope), then how the project is filed (group, goals, type, tags, refs). */}
        <div className="card project-summary" data-testid="project-summary">
          <dl className="project-facts project-facts-main">
            <Field name="lifecycle" label="Status" main>
              {canWrite ? (
                <button
                  type="button"
                  className="entry-status-button"
                  aria-haspopup="dialog"
                  aria-label={`Status of project ${project.title}: ${LIFECYCLE_PILL[project.lifecycle] ?? project.lifecycle}. Show the status options`}
                  data-testid="project-header-lifecycle-pill"
                  onClick={(event) => { openedBy(event.currentTarget); setStep({ kind: 'explain' }); }}
                >
                  <span className="pill">{LIFECYCLE_PILL[project.lifecycle] ?? project.lifecycle}</span>
                </button>
              ) : <span className="pill" data-testid="project-header-lifecycle-pill">{LIFECYCLE_PILL[project.lifecycle] ?? project.lifecycle}</span>}
            </Field>
            <Field name="health" label="Health" main>{edit('health', <StatusPill kind={project.health} />)}</Field>
            <Field name="start" label={event ? 'Dates' : 'Start'} id={event ? 'project-field-dates' : 'project-field-start'} main>
              {canWrite
                ? <>{edit('startDate', <span>{startText}</span>)}{event ? <><span>{' to '}</span>{edit('finishDate', <span>{project.finishDate ? formatDate(project.finishDate) : 'no end date'}</span>)}</> : null}</>
                : <span>{startText}{event && project.finishDate ? ` to ${formatDate(project.finishDate)}` : ''}</span>}
            </Field>
            {scope ? (
              <Field name="scope" label="Scope" id="project-field-scope" main>
                {canWrite && fromTasks !== null
                  ? <LockedValue display={<span>{scope.text}</span>} reason={sizeLockText(fromTasks, units)} testId="project-edit-sizedays-locked" />
                  : edit('sizeDays', <span>{scope.text}</span>)}
                {scope.band ? <Tooltip text="Derived from the size"><span tabIndex={0} data-testid="project-header-band"><Chip>{scope.band}</Chip></span></Tooltip> : null}
              </Field>
            ) : null}
            {canWrite && !event ? (
              <Field name="remaining" label="Remaining days" main>
                {workIsOver(project) ? <span data-testid="project-header-remaining-over">{DASH}</span> : fromTasks !== null
                  ? <LockedValue display={<span>{!sizing.data || sizing.data.schedule?.remainingDays === null || sizing.data.schedule?.remainingDays === undefined ? DASH : effort(sizing.data.schedule.remainingDays, units)}</span>} reason={`left of the Scope ${sizeLockText(fromTasks, units)}`} testId="project-edit-remainingdays-locked" />
                  : edit('remainingDays', <span>{project.remainingDays === null ? <span className="muted">Not entered</span> : effort(project.remainingDays, units)}</span>)}
              </Field>
            ) : null}
            {end && !event ? (
              <Field name="end" label="End date" main>
                <span>{end.text}</span>
                {end.tag ? <Chip>{end.tag}</Chip> : null}
              </Field>
            ) : null}
            {deadline ? <Field name="deadline" label="Deadline" main wide><Chip variant="info">{deadline}</Chip></Field> : null}
          </dl>
          <dl className="project-facts">
            <Field name="group" label="Group">{edit('groupId', <Chip>{group?.name ?? 'No group'}</Chip>)}</Field>
            <Field name="goals" label={project.goalIds.length > 1 ? 'Goals' : 'Goal'}>{edit('goalIds', <>{goalChips}</>)}</Field>
            <Field name="type" label="Type"><Chip>{labelOf('project.type', project.type)}</Chip></Field>
            {project.tags.length > 0 || canWrite ? (
              <Field name="tags" label="Tags">{edit('tags', project.tags.length > 0 ? <>{project.tags.map((tag) => <Chip key={tag}>{tag}</Chip>)}</> : <span className="muted">No tags</span>)}</Field>
            ) : null}
            {project.epic || canWrite ? (
              <Field name="epic" label="Epic">
                {edit('epic', project.epic ? refChips([{ system: 'jira', key: project.epic, url: null, note: null }], jira, 'project-header-epic') : <span className="muted">No Epic</span>, project.epic ? 'text' : 'value')}
              </Field>
            ) : null}
            {canWrite ? (
              <Field name="summary" label="Summary" wide>{edit('summary', project.summary ? <span>{project.summary}</span> : <span className="muted">No summary</span>)}</Field>
            ) : null}
            {canWrite && !project.healthNote ? (
              <Field name="healthnote-empty" label="Health note" wide>{edit('healthNote', <span className="muted">No health note</span>)}</Field>
            ) : null}
          </dl>
        </div>
        {project.healthNote ? (
          <div className="project-health-note quote-bg" data-testid="project-header-healthnote">
            <span className="project-health-label">Health note</span>
            {edit('healthNote', <Markdown source={project.healthNote} />, 'text')}
          </div>
        ) : null}
      </EditGroup>
      {canWrite ? <StatusDialog open={step?.kind === 'explain'} bundle={bundle} sizing={sizing.data} today={context.today} failed={(sizing.isError && !sizing.data) || (today.isError && !today.data)} onClose={closeStatus} onChoose={(to) => setStep({ kind: 'change', to })} onClosure={() => setStep({ kind: 'closure' })} /> : null}
      {/* after the explanation: it closes first, so the next dialog keeps the keyboard */}
      {canWrite && step?.kind === 'change' ? <StatusChangeDialog projectKey={project.key} title={project.title} to={step.to} onClose={closeStatus} /> : null}
      {canWrite && step?.kind === 'closure' ? <ClosureDialog projectKey={project.key} onClose={closeStatus} /> : null}
    </header>
  );
}

function Body({ bundle }: { bundle: ProjectBundle }) {
  const key = bundle.project.key;
  const drawer = useProjectDrawer();
  const sizing = useProjectSizing(key, true);
  const plan = useProjectPlan(key, true);
  const tracker = useProjectTracker(bundle.project.id);
  const settings = useSettings();
  const prefs = usePrefs();
  const units: UnitContext = { units: prefs.units ?? settings.data?.unitDisplay ?? 'days', hoursPerDay: settings.data?.hoursPerDay ?? 7.5 };
  const jira = settings.data?.jiraBaseUrl ?? null;
  const event = bundle.project.type === 'event';
  const workDoneNotClosed = projectNotes(plan.data?.scheduleNotes ?? [], bundle.project.id).some((note) => note.code === 'finish.work_done_not_closed');
  const settled = !sizing.isPending && !plan.isPending && !tracker.isPending && !sizing.isFetching && !plan.isFetching && !tracker.isFetching;
  // OWN-D19: a link such as `#project-row-milestone-<id>` scrolls to that row, focuses and flashes it once the tables are on screen: once per
  // navigation (`location.key` and hash), so a background re-fetch (which only flips `settled`) does not jump again; a second link to this page is a new key.
  const location = useLocation();
  const handled = useRef<string | null>(null);
  useEffect(() => {
    const navigation = `${location.key}${location.hash}`; // a new link (key) or a hash typed into the address bar (hash only)
    if (!settled || handled.current === navigation) return;
    handled.current = navigation;
    const target = rowHashTarget(location.hash);
    if (target) jumpToRow(target, document);
  }, [settled, location.key, location.hash]);
  return (
    <section data-testid="project-page" aria-label={bundle.project.title}>
      <Header bundle={bundle} sizing={sizing} units={units} jira={jira} />
      <div className="project-section" data-testid="project-section-triangle">
        <h2 className="project-section-title">Scope · People · End date</h2>
        <div className="row-actions project-panel-actions">
          <Button id={SIZE_OPENER_ID} testId="project-size-open" onClick={() => drawer.openDrawer('size')}>Scope and End date…</Button>
          {/* R3-ASSIST (UI-364): an event is dated by hand and a closed project has its End date */}
          {!event && PLAN_LIFECYCLES.includes(bundle.project.lifecycle) ? <Button id={FINISH_BY_OPENER_ID} testId="project-finishby-open" onClick={() => drawer.openDrawer('finishby')}>Finish by…</Button> : null}
        </div>
        {sizing.data === undefined ? ( // OWN-D17: a failed background re-fetch keeps the panel; only a read that never answered shows the error
          sizing.isError
            ? <ErrorState area="project-triangle" error={sizing.error} onRetry={() => void sizing.refetch()} />
            : <LoadingState area="project-triangle" rows={3} label="Loading" />
        ) : (
          <Panel sizing={sizing.data} people={bundle.people} units={units} facts={{ milestones: bundle.milestones, workDoneNotClosed }} />
        )}
      </div>
      <BriefSection bundle={bundle} units={units} />
      <MilestonesSection bundle={bundle} sizing={sizing} plan={plan} jira={jira} />
      <TasksSection bundle={bundle} sizing={sizing} units={units} jira={jira} event={event} />
      <WaitsSection bundle={bundle} event={event} />
      <PeopleSection bundle={bundle} sizing={sizing} />
      <DependenciesSection bundle={bundle} tracker={tracker} />
      <NotesSection bundle={bundle} plan={plan} />
      <DatedItemsSection bundle={bundle} plan={plan} />
      <ProjectDrawerHost projectKey={key} bundle={bundle} units={units} />
      <Behind query={sizing} testId="project-figures-behind" over />
      <UnsavedGuard />
      {settled ? <span className="sr-only" data-testid="project-ready" /> : null}
    </section>
  );
}

/**
 * OWN-D148: the not-found state of the project page. For a signed-in writer whose key is that of an archived project it adds one line, so that a link
 * kept from before the archive says what happened; a viewer, and everybody for any other key, sees the usual state and nothing more.
 */
function MissingProject({ projectKey }: { projectKey: string }) {
  const session = useSession();
  const archived = useIsArchived(projectKey, canWriteWaits(session.data));
  return (
    <>
      <NotFoundState area="project" />
      {archived.data === true ? <p className="state-note" role="status" data-testid="project-archived-note">This project is archived. An owner can unarchive it in <Link to="/settings/projects">Settings</Link>.</p> : null}
    </>
  );
}

export function ProjectPage() {
  const { key = '' } = useParams();
  const project = useProject(key);
  if (project.isPending) return <LoadingState area="project" label="Loading the project" />;
  if (project.isError) {
    const status = project.error instanceof ApiError ? project.error.status : 0;
    // an unknown and a hidden key both answer 404 (API-070); the page says so in one text (also when a background re-fetch finds it gone)
    if (status === 404 || status === 403) return <MissingProject projectKey={key} />;
    // OWN-D17: any other failed re-fetch keeps the page that is on screen
    if (project.data === undefined) return <ErrorState area="project" error={project.error} onRetry={() => void project.refetch()} />;
  }
  // a retired key answered 308 and the client followed it: show the canonical address
  if (project.data.project.key !== key) return <Navigate to={canonicalProjectHref(project.data.project.key, window.location.search, window.location.hash)} replace />;
  return <SaveTurns><Body bundle={project.data} /></SaveTurns>;
}
