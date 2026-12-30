// P6b: the Quarters screen at `/quarters` (UI-540, UI 4.8), the dashboard tab Quarters, read-only. Data comes from
// `plan.quarters` through the generated client; the URL holds the filters (UI-110) and the optional `from`/`to`. The engine
// decides which projects are in a quarter and their status text (BR-FISCAL); this page only shows them. Not built here:
// the date editor (Entry) and the print layout (Menu).
import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Banner, Button, Card, Chip, EmptyState, ErrorState, FilterBar, FilteredEmptyState, Legend, LoadingState, PageTitle, activeChips, clearFilters, parseFilters } from '../../components/index.ts';
import type { LegendItem } from '../../components/index.ts';
import { useGoalOptions, usePeopleOptions } from '../../api/queries.ts';
import { goalSeries } from '../../styles/tokens.ts';
import { useQuarters } from './queries.ts';
import { SPANS, cardSlug, coveredRange, datesText, liveWindow, moveRange, noScheduleText, noStartHeading, parseWindow, projectsHeading, selectedSpan, spanRange } from './cards.ts';
import type { NoStartProject, QuarterCard, QuarterProject, QuartersData } from './cards.ts';
import { NewProjectButton } from '../projects/NewProject.tsx';
import './quarters.css';

interface GoalInfo { id: string; name: string; rank: number }

function GoalDot({ goalIds, goals }: { goalIds: readonly string[]; goals: ReadonlyMap<string, GoalInfo> }) {
  const first = goalIds[0] ? goals.get(goalIds[0]) : undefined;
  const series = goalSeries(first ? first.rank : null);
  const names = goalIds.map((id) => goals.get(id)?.name).filter((name): name is string => Boolean(name));
  const label = names.length > 0 ? names.join(', ') : 'No goal';
  // UI-033: the colour is never the only cue; the goal name is text for assistive technology and the tooltip.
  return (
    <span className={series.pattern ? 'q-dot q-dot-pattern' : 'q-dot'} style={{ ['--q-dot' as string]: series.colorVar }} title={`Goal: ${label}`} data-testid="quarters-dot-goal">
      <span className="sr-only">Goal: {label}</span>
    </span>
  );
}

function ProjectEntry({ project, goals }: { project: QuarterProject; goals: ReadonlyMap<string, GoalInfo> }) {
  return (
    <li className="q-project" data-testid={`quarters-project-${project.key}`}>
      <div className="q-head">
        <GoalDot goalIds={project.goalIds} goals={goals} />
        <Link className="q-title" to={`/projects/${project.key}`}>{project.title}</Link>
        <Chip testId={`quarters-chip-status-${project.key}`}>{project.status}</Chip>
      </div>
      <p className="q-meta">{datesText(project)}</p>
      {/* OWN-D53: no team and scope line and no list of the quarter's dates; the read model keeps them */}
    </li>
  );
}

function QuarterCardView({ quarter, goals }: { quarter: QuarterCard; goals: ReadonlyMap<string, GoalInfo> }) {
  const slug = cardSlug(quarter.quarter.label);
  return (
    <Card title={`${quarter.quarter.label} · ${quarter.quarter.range}`} testId={`quarters-card-${slug}`}>
      <p className="q-count" data-testid={`quarters-count-${slug}`}>{projectsHeading(quarter.projectCount)}</p>
      {quarter.projects.length > 0 ? (
        <ul className="q-projects">
          {quarter.projects.map((project) => <ProjectEntry key={project.projectId} project={project} goals={goals} />)}
        </ul>
      ) : null}
    </Card>
  );
}

/** P4 (OWN-D75): the projects with no start date, after the quarters: they belong to no quarter whatever the range, and show no dates. */
function NoStartCard({ projects, goals }: { projects: readonly NoStartProject[]; goals: ReadonlyMap<string, GoalInfo> }) {
  return (
    <Card title="No schedule" testId="quarters-nostart">
      <p className="q-count" data-testid="quarters-nostart-count">{noStartHeading(projects.length)}</p>
      <ul className="q-projects">
        {projects.map((project) => (
          <li key={project.projectId} className="q-project" data-testid={`quarters-nostart-project-${project.key}`}>
            <div className="q-head">
              <GoalDot goalIds={project.goalIds} goals={goals} />
              <Link className="q-title" to={`/projects/${project.key}`}>{project.title}</Link>
            </div>
            <p className="q-meta">{noScheduleText(project.missing)}</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

const projectTotal = (data: QuartersData): number => new Set([...data.quarters.flatMap((quarter) => quarter.projects), ...data.noStart].map((project) => project.projectId)).size;

export function QuartersPage() {
  const [params, setParams] = useSearchParams();
  const filters = parseFilters(params);
  const filtersActive = activeChips(filters).length > 0;
  const from = params.get('from');
  const to = params.get('to');
  const range = parseWindow(from, to);
  const invalid = (from !== null || to !== null) && range === null;

  const quarters = useQuarters(filters, range);
  const goalsQuery = useGoalOptions();
  const people = usePeopleOptions();

  const ordered = useMemo(() => [...(goalsQuery.data ?? [])].sort((a, b) => a.sortOrder - b.sortOrder), [goalsQuery.data]);
  const goals = useMemo(() => new Map(ordered.map((g, rank): [string, GoalInfo] => [g.id, { id: g.id, name: g.name, rank }])), [ordered]);
  const legend: LegendItem[] = [
    ...ordered.filter((g) => !g.archived).map((g) => {
      const rank = goals.get(g.id)?.rank ?? 0;
      const series = goalSeries(rank);
      return { key: g.id, label: rank > 6 ? `${g.name} (pattern = goal 8 or later)` : g.name, color: series.colorVar, pattern: series.pattern };
    }),
    { key: 'nogoal', label: 'No goal', color: 'var(--pp-nogoal)' },
  ];

  const data = quarters.data;
  const covered = data ? coveredRange(data.quarters) : null;
  const total = data ? projectTotal(data) : 0;
  const span = selectedSpan(range);

  // UC-42: every write starts from the live URL (as Workload and the Roadmap do): react-router's updater is handed the parameters of the
  // render that made it, and `covered` is the answer on screen, which is one step behind while the next quarter loads. A second click on
  // an arrow before the first has rendered therefore moves from the range the first one asked for.
  const setRange = (next: { from: string; to: string } | null) => {
    const copy = new URLSearchParams(window.location.search);
    if (next) {
      copy.set('from', next.from);
      copy.set('to', next.to);
    } else {
      copy.delete('from');
      copy.delete('to');
    }
    setParams(copy);
  };
  const asked = () => liveWindow(window.location.search, covered);
  const move = (direction: -1 | 1) => { const range = asked(); if (range) setRange(moveRange(range, direction)); };

  // No project anywhere: the empty text, or the filtered-empty text while filters are on. A range the user moved to stays
  // navigable (the toolbar is above), and its quarters show "0 projects in progress".
  const empty = data !== undefined && total === 0 && range === null;
  const names = new Map<string, string>([...(goalsQuery.data ?? []).map((g): [string, string] => [g.id, g.name]), ...(people.data ?? []).map((p): [string, string] => [p.id, p.name])]);
  const emptyState = filtersActive
    ? <FilteredEmptyState area="quarters" chips={activeChips(filters).map((chip) => ({ key: chip.key, label: chip.kind === 'q' ? `Text: ${chip.value}` : `${chip.kind}: ${names.get(chip.value) ?? chip.value}` }))} onClear={() => setParams((current) => clearFilters(current))} />
    : <EmptyState area="quarters" title="No projects in the plan" action={<NewProjectButton testId="quarters-empty-new" guard />} />;

  let body;
  if (quarters.isPending) body = <LoadingState area="quarters" label="Loading the quarters" />;
  else if (quarters.isError && !data) body = <ErrorState area="quarters" error={quarters.error} onRetry={() => void quarters.refetch()} />;
  else if (data) {
    body = (
      <>
        {empty ? null : (
        <div className="q-controls" role="toolbar" aria-label="Quarter range" data-testid="quarters-toolbar">
          <div className="q-group" role="group" aria-label="Move by a quarter">
            <Button size="sm" aria-label="Earlier quarter" title="Earlier quarter" testId="quarters-button-earlier" disabled={!covered} onClick={() => move(-1)}><span aria-hidden="true">◀</span></Button>
            <Button size="sm" aria-label="Later quarter" title="Later quarter" testId="quarters-button-later" disabled={!covered} onClick={() => move(1)}><span aria-hidden="true">▶</span></Button>
          </div>
          <div className="q-group" role="group" aria-label="Quarters shown">
            <Button size="sm" variant={range === null ? 'primary' : 'secondary'} aria-pressed={range === null} testId="quarters-button-span-window" onClick={() => setRange(null)}>Window</Button>
            {SPANS.map((n) => (
              <Button key={n} size="sm" variant={span === n ? 'primary' : 'secondary'} aria-pressed={span === n} testId={`quarters-button-span-${n}`} disabled={!covered} onClick={() => { const range = asked(); if (range) setRange(spanRange(range, n)); }}>{n} quarters</Button>
            ))}
          </div>
        </div>
        )}
        {empty ? emptyState : (
          <>
            <Legend label="Bar colour = first goal" items={legend} testId="quarters-legend-goals" />
            <div className="q-grid" data-testid="quarters-grid">
              {data.quarters.map((quarter) => <QuarterCardView key={quarter.quarter.label} quarter={quarter} goals={goals} />)}
              {data.noStart.length > 0 ? <NoStartCard projects={data.noStart} goals={goals} /> : null}
            </div>
          </>
        )}
        {data.tail.projectsContinuingPastLastQuarter > 0 ? (
          <p className="q-tail" data-testid="quarters-tail">{data.tail.projectsContinuingPastLastQuarter === 1 ? '1 project continues' : `${data.tail.projectsContinuingPastLastQuarter} projects continue`} past the last quarter shown.</p>
        ) : null}
        {!quarters.isFetching && !quarters.isPlaceholderData ? <span className="sr-only" data-testid="quarters-ready" /> : null}
      </>
    );
  }

  return (
    <section data-testid="quarters-section-page">
      <PageTitle>Quarters</PageTitle>
      {invalid ? <Banner tone="warn" testId="quarters-banner-range">That range isn&apos;t valid — showing the default</Banner> : null}
      <div id="filters" tabIndex={-1}>
        <FilterBar result={data ? { shown: total, total, noun: total === 1 ? 'project' : 'projects' } : undefined} />
      </div>
      {quarters.isError && data ? <ErrorState area="quarters" error={quarters.error} onRetry={() => void quarters.refetch()} /> : null}
      {body}
    </section>
  );
}
