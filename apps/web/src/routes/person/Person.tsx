// OWN-D141 (UI-500, UI-501, OWN-D138): the Person page at `/team/:id`: who the person is, their capacity, the projects they are on and their load by
// month, from one read (`plan.person`). The owner and a planner change the capacity in the dialog of Team and Workload (OWN-D132) and an allocation in
// place; while either is edited the table of load shows the figures of the server's preview (OWN-D123). Everyone else reads. No tabs, no milestones
// (OWN-D37), no notes (OWN-D34), no assignment dates (OWN-D128). OWN-D169: the open dependencies the person owns, and Hand over… on each project row, one
// project at a time.
import { useCallback, useMemo, useRef, useState } from 'react';
import type { ReactNode, Ref } from 'react';
import { Link, useParams } from 'react-router';
import { Button, Chip, DataTable, ErrorState, LoadingState, NotFoundState, PageTitle } from '../../components/index.ts';
import type { Column } from '../../components/index.ts';
import { EditGroup, UnsavedGuard, leaveEdit, useOpenerFocus } from '../../components/entry/index.ts';
import type { PreviewData } from '../../components/entry/index.ts';
import { ApiError } from '../../api/errors.ts';
import { useSession, useSettings, useToday } from '../../api/queries.ts';
import { formatDate } from '../../dates.ts';
import { usePrefs } from '../../shell/prefs.ts';
import { awayInMonth, capacityInMonthText, cellKey, cellLabel, cellText, previewLabel, previewText, workText } from '../workload/load.ts';
import type { LoadMonth } from '../workload/load.ts';
import '../workload/load.css';
import { AllocationEdit } from '../project/AllocationEdit.tsx';
import { canPlan } from '../settings/settings.ts';
import { CapacityDialog } from '../team/CapacityDialog.tsx';
import { overlayOf } from '../team/capacityForm.ts';
import type { CapacityRow, LoadImpact } from '../team/capacityForm.ts';
import { capacityChanges, capacityText, companyText, kindText, statusText } from '../team/team.ts';
import { allocationSentences } from './effect.ts';
import { sectionTitle } from '../dependencies/tracker.ts';
import type { SectionState } from '../dependencies/tracker.ts';
import { HandOver } from './HandOver.tsx';
import { usePlaces, withPlaces } from './owned.ts';
import type { OwnedDependency } from './owned.ts';
import { factsOf, horizon, monthLines, noLoadText } from './person.ts';
import type { PersonAssignment, PersonMonth } from './person.ts';
import { usePersonPlan, usePlannedProjects } from './queries.ts';
import type { PersonResult } from './queries.ts';
import './person.css';

function Section({ id, title, headingRef, children }: { id: string; title: string; headingRef?: Ref<HTMLHeadingElement>; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} className="person-section" data-testid={id}>
      <h2 id={`${id}-heading`} {...(headingRef ? { ref: headingRef, tabIndex: -1 } : {})}>{title}</h2>
      {children}
    </section>
  );
}

const allocationShown = (value: number | null): ReactNode => (value === null ? <Chip variant="warn">No allocation</Chip> : `${value}%`);

function Body({ result, limits }: { result: PersonResult; limits: readonly number[] }) {
  const { data, months } = result;
  const person = factsOf(data.person);
  const { load } = data;
  const assignments = data.assignments ?? [];
  const writer = canPlan(useSession().data);
  const settings = useSettings();
  const prefs = usePrefs();
  const units = { units: prefs.units ?? settings.data?.unitDisplay ?? 'days', hoursPerDay: settings.data?.hoursPerDay ?? 7.5 };
  const stakeholder = person.kind === 'stakeholder';

  const [editing, setEditing] = useState(false);
  const [impact, setImpact] = useState<LoadImpact | null>(null);
  const onAllocation = useCallback((answer: PreviewData | null) => setImpact(answer?.impact?.load ?? null), []);
  const capacityButton = useRef<HTMLButtonElement>(null);
  const remember = useOpenerFocus(editing, capacityButton);
  const view = useMemo(() => ({ months: months.map((month) => month.ym), filtered: false }), [months]);
  const overlay = overlayOf(impact, view, cellKey);
  const noLoad = noLoadText(person, load);

  const planned = usePlannedProjects(writer && assignments.length > 0);
  const [handing, setHanding] = useState<PersonAssignment | null>(null);
  const projectsHeading = useRef<HTMLHeadingElement>(null); // the row is gone after a hand-over
  const rememberRow = useOpenerFocus(handing !== null, projectsHeading);
  const ownedRows = data.dependenciesOwned ?? [];
  const places = usePlaces(ownedRows.length > 0);
  const owned = withPlaces(ownedRows, places.data);

  const columns: Column<PersonAssignment>[] = [
    { key: 'project', header: 'Project', render: (a) => <Link to={`/projects/${a.projectKey}`} data-testid={`person-assignment-${a.assignmentId}-project`}>{a.title}</Link>, title: (a) => a.title },
    { key: 'role', header: 'Role', render: (a) => a.role ?? <span className="muted">—</span> },
    {
      key: 'allocation',
      header: 'Allocation %',
      numeric: true,
      render: (a) => (
        <span data-testid={`person-assignment-${a.assignmentId}-allocation`}>
          {writer ? (
            <AllocationEdit
              assignment={{ id: a.assignmentId, version: a.assignmentVersion, allocationPercent: a.allocationPercent }}
              label={`allocation of ${person.name} on ${a.title}`}
              testId={`person-allocation-${a.assignmentId}`}
              display={allocationShown(a.allocationPercent)}
              projectId=""
              say={(preview) => (stakeholder ? [] : allocationSentences(preview.impact?.load, person, view))}
              onPreview={onAllocation}
            />
          ) : allocationShown(a.allocationPercent)}
        </span>
      ),
    },
    { key: 'end', header: 'Project End date', render: (a) => <span data-testid={`person-assignment-${a.assignmentId}-end`}>{a.effectivePeriod?.to ? formatDate(a.effectivePeriod.to) : <span className="muted">No End date</span>}</span> },
    ...(writer && planned.data && assignments.some((a) => planned.data.has(a.projectId)) ? [{
      key: 'actions',
      header: 'Actions',
      render: (a: PersonAssignment) => (planned.data.has(a.projectId) ? (
        <Button
          size="sm"
          aria-label={`Hand over the work of ${person.name} on ${a.title}`}
          testId={`person-assignment-${a.assignmentId}-handover`}
          onClick={(event) => { const trigger = event.currentTarget; leaveEdit(() => { rememberRow(trigger); setHanding(a); }); }}
        >
          Hand over…
        </Button>
      ) : null),
    }] : []),
  ];
  const ownedColumns: Column<OwnedDependency>[] = [
    { key: 'title', header: 'Dependency', render: (d) => (d.href ? <Link to={d.href} data-testid={`person-dependency-${d.dependencyId}-link`}>{d.title}</Link> : d.title), title: (d) => d.title },
    { key: 'project', header: 'Project', render: (d) => d.project ?? <span className="muted">—</span> },
    { key: 'need', header: 'Needed by', render: (d) => (d.need ? `${formatDate(d.need)}${d.needCalculated ? ' (calculated)' : ''}` : <span className="muted">No date</span>) },
    { key: 'state', header: 'State', render: (d) => sectionTitle(d.state as SectionState, null) },
  ];

  const rows = load === undefined || noLoad !== null ? [] : months.map((month, index) => ({ month, index }));
  const loadColumns: Column<{ month: PersonMonth; index: number }>[] = load === undefined ? [] : [
    { key: 'month', header: 'Month', render: ({ month }) => month.label },
    {
      key: 'allocated',
      header: 'Allocated',
      render: ({ month, index }) => {
        const change = overlay.get(cellKey(load.key, month.ym));
        const label = change ? previewLabel(load, month as LoadMonth, index, change) : cellLabel(load, month as LoadMonth, index, limits);
        return (
          <span className="load-cell person-load-cell" data-band={change?.bandAfter ?? load.band[index] ?? 'none'} data-preview={change ? 'true' : undefined} data-testid={`person-load-${month.ym}`}>
            <span aria-hidden="true">{change ? previewText(change) : cellText(load, index)}{!change && load.over[index] === true ? ' over-allocated' : ''}</span>
            <span className="sr-only">{label}</span>
          </span>
        );
      },
    },
    { key: 'work', header: 'Work', render: ({ month, index }) => <span data-testid={`person-load-${month.ym}-work`}>{workText(load.workDays[index] ?? 0, units)}</span> },
    { key: 'capacity', header: 'Capacity', render: ({ month, index }) => <span data-testid={`person-load-${month.ym}-capacity`}>{capacityInMonthText(load, index)}</span> },
    {
      key: 'projects',
      header: 'Projects',
      render: ({ month, index }) => {
        const lines = monthLines(load, month.ym, units, load.availableDays[index], awayInMonth(load, index));
        return lines.length === 0 ? <span className="muted">—</span> : (
          <ul className="team-changes" data-testid={`person-load-${month.ym}-projects`}>
            {lines.map((line) => <li key={line.key}>{line.projectKey ? <Link to={`/projects/${line.projectKey}`}>{line.name}</Link> : line.name} — {line.detail}</li>)}
          </ul>
        );
      },
    },
  ];
  const changes = capacityChanges((data.capacity ?? []) as CapacityRow[]);

  return (
    <section data-testid="person-page" aria-label={person.name}>
      <nav aria-label="Breadcrumb" className="crumbs"><Link to="/team">Team</Link> › {person.name}</nav>
      <PageTitle testId="person-name">{person.name}</PageTitle>
      <p className="person-facts">
        <Chip testId="person-kind">{kindText(person)}</Chip>
        <Chip testId="person-status" variant={person.active ? undefined : 'warn'}>{statusText(person)}</Chip>
        {person.company ? <Chip testId="person-company">{companyText(person)}</Chip> : null}
      </p>

      {stakeholder ? null : (
        <Section id="person-section-capacity" title="Capacity">
          <p><span data-testid="person-capacity-today">Today: {capacityText(load?.availabilityToday)}</span></p>
          {changes.length === 0 ? null : <ul className="team-changes" data-testid="person-capacity-changes">{changes.map((line) => <li key={line}>{line}</li>)}</ul>}
          {writer ? (
            <p>
              <Button
                ref={capacityButton}
                testId="person-button-capacity"
                aria-label={`Capacity… of ${person.name}`}
                onClick={(event) => {
                  const trigger = event.currentTarget;
                  leaveEdit(() => {
                    remember(trigger);
                    document.getElementById('person-section-load')?.scrollIntoView({ block: 'end' }); // the dialog opens at the top of the window, the table shows the new figures under it
                    setEditing(true);
                  });
                }}
              >
                Capacity…
              </Button>
            </p>
          ) : null}
        </Section>
      )}

      <Section id="person-section-assignments" title="Projects" headingRef={projectsHeading}>
        {assignments.length === 0 ? <p className="muted" data-testid="state-empty-person">Not on any project.</p> : (
          <EditGroup>
            <DataTable columns={columns} rows={assignments} rowKey={(a) => a.assignmentId} caption={`Projects ${person.name} is on`} testId="person-assignments-table" rowTestId={(a) => `person-assignment-${a.assignmentId}`} regionLabel="Projects table" />
          </EditGroup>
        )}
        {writer && planned.isError && planned.data === undefined ? <p><span className="field-error">Which projects can be handed over could not be read.</span> <Button size="sm" testId="person-handover-retry" onClick={() => void planned.refetch()}>Try again</Button></p> : null}
      </Section>

      <Section id="person-section-dependencies" title="Open dependencies owned">
        {owned.length === 0 ? <p className="muted" data-testid="person-no-dependencies">Owns no open dependency.</p> : (
          <DataTable columns={ownedColumns} rows={owned} rowKey={(d) => d.dependencyId} caption={`Open dependencies ${person.name} owns`} testId="person-dependencies-table" rowTestId={(d) => `person-dependency-${d.dependencyId}`} regionLabel="Dependencies table" />
        )}
        {places.isError && places.data === undefined ? <p><span className="field-error">The projects of these dependencies could not be read, so they have no link.</span> <Button size="sm" testId="person-dependencies-retry" onClick={() => void places.refetch()}>Try again</Button></p> : null}
      </Section>

      <Section id="person-section-load" title="Load by month">
        {noLoad !== null ? <p className="muted" data-testid="person-no-load">{noLoad}</p> : (
          <DataTable columns={loadColumns} rows={rows} rowKey={({ month }) => month.ym} caption={`Load of ${person.name} by month`} testId="person-load-strip" rowTestId={({ month }) => `person-load-row-${month.ym}`} regionLabel="Load table" />
        )}
      </Section>

      {writer ? (
        <>
          <UnsavedGuard />
          <CapacityDialog person={editing ? person : null} onClose={() => setEditing(false)} view={view} onPreview={setImpact} />
          {handing ? <HandOver key={handing.assignmentId} person={person} assignment={handing} onClose={() => setHanding(null)} /> : null}
        </>
      ) : null}
      <span className="sr-only" data-testid="person-ready" />
    </section>
  );
}

function Loaded({ id }: { id: string }) {
  const settings = useSettings();
  const today = useToday();
  const read = usePersonPlan(id, settings.data && today.data ? horizon(today.data, settings.data.windowMonths) : null);
  // an unknown, a deleted and a malformed id read alike (API-070)
  if (read.isError && read.error instanceof ApiError && [403, 404, 422].includes(read.error.status)) return <NotFoundState area="person" />;
  if (read.data && settings.data) return <Body result={read.data} limits={settings.data.loadBands} />; // OWN-D17: a failed re-read keeps the page
  const failed = [settings, today, read].filter((query) => query.isError && query.data === undefined);
  if (failed.length > 0) return <ErrorState area="person" error={failed[0]?.error} onRetry={() => failed.forEach((query) => void query.refetch())} />;
  return <LoadingState area="person" label="Loading the person" />;
}

export function PersonPage() {
  const { id = '' } = useParams();
  return <Loaded key={id} id={id} />;
}
