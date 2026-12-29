// P6b: the Goals screen at `/goals` (UI-555, UI 4.9), the dashboard tab Goals. A card per goal in `sortOrder` with its
// outcome (Markdown), its in-plan projects and four figures the engine computed; data comes from `plan.goals` through the
// generated client. The owner and a planner edit the
// outcome in place (OWN-D111); everything else about a goal is edited in Settings, Goals. Not built: reordering by drag (Friendly).
import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Card, Chip, EmptyState, ErrorState, FilterBar, FilteredEmptyState, Legend, LoadingState, Markdown, PageTitle, activeChips, clearFilters, parseFilters } from '../../components/index.ts';
import type { LegendItem } from '../../components/index.ts';
import { EditGroup, InlineEdit, UnsavedGuard } from '../../components/entry/index.ts';
import { usePeopleOptions, useSession, useSettings, useToday } from '../../api/queries.ts';
import { usePrefs } from '../../shell/prefs.ts';
import { goalSeries } from '../../styles/tokens.ts';
import { useGoalRecords } from '../settings/queries.ts';
import { parseOutcome, referenceFailure } from '../settings/reference.ts';
import type { Goal } from '../settings/reference.ts';
import { canPlan } from '../settings/settings.ts';
import { updateGoal, useThenReread } from '../settings/writes.ts';
import { useGoals } from './queries.ts';
import { isHex, nextMilestoneText, projectCountText, scopeText, visibleGoals } from './cards.ts';
import type { GoalCard, GoalProject, ScopeContext } from './cards.ts';
import './goals.css';

function ProjectList({ projects, area }: { projects: readonly GoalProject[]; area: string }) {
  if (projects.length === 0) return <p className="g-empty" data-testid={`goals-empty-${area}`}>No project serves this goal.</p>;
  return (
    <ul className="g-projects" aria-label="Projects">
      {projects.map((project) => (
        <li key={project.projectId} className="g-project" data-testid={`goals-project-${project.key}`}>
          <Link to={`/projects/${project.key}`}>{project.title}</Link>
          <Chip>{project.statusLabel}</Chip>
        </li>
      ))}
    </ul>
  );
}

function Kpis({ count, scope, milestone, atRisk }: { count: number; scope: string; milestone: string; atRisk: number }) {
  return (
    <dl className="g-kpis">
      <div><dt>Projects</dt><dd>{count}</dd></div>
      <div><dt>Scope</dt><dd>{scope}</dd></div>
      <div><dt>Next milestone</dt><dd>{milestone}</dd></div>
      <div><dt>At risk</dt><dd>{atRisk}</dd></div>
    </dl>
  );
}

/** The outcome; for a writer a click on it opens the editor (OWN-D137). `record` is the goal as `goals.list` holds it: the card's own read model has no version. */
function Outcome({ goal, record }: { goal: GoalCard; record: Goal | undefined }) {
  const thenReread = useThenReread();
  const shown = goal.outcome ? <div className="g-outcome" data-testid={`goals-outcome-${goal.goalId}`}><Markdown source={goal.outcome} /></div> : null;
  if (!record) return shown;
  return (
    <div className="g-edit">
      <InlineEdit<string>
        name={goal.goalId}
        label={`outcome of ${goal.name}`}
        testId={`goals-edit-${goal.goalId}`}
        affordance="text"
        editor="markdown"
        width="wide"
        display={shown ?? <p className="g-empty">No outcome yet.</p>}
        initial={record.outcome}
        parse={parseOutcome}
        same={(value) => value === record.outcome}
        save={(value) => thenReread(updateGoal(record, { outcome: value }), 'filter-options')}
        failure={(error) => referenceFailure(error, 'goal', 'save', ['outcome'])}
        currentText={(current) => String(current.outcome ?? '')}
        keepMine
      />
    </div>
  );
}

export function GoalsPage() {
  const [params, setParams] = useSearchParams();
  const filters = parseFilters(params);
  const filtersActive = activeChips({ ...filters, goal: [] }).length > 0;
  const showArchived = params.get('archived') === '1';

  const goals = useGoals(filters);
  const settings = useSettings();
  const people = usePeopleOptions();
  const today = useToday().data;
  const session = useSession();
  const writer = canPlan(session.data);
  const records = useGoalRecords(writer);
  const prefs = usePrefs();
  const scope: ScopeContext = useMemo(() => ({ units: prefs.units ?? settings.data?.unitDisplay ?? 'days', hoursPerDay: settings.data?.hoursPerDay ?? 7.5 }), [prefs.units, settings.data?.unitDisplay, settings.data?.hoursPerDay]);

  const data = goals.data;
  const ranked = useMemo(() => [...(data?.goals ?? [])].sort((a, b) => a.sortOrder - b.sortOrder), [data?.goals]);
  const rankOf = useMemo(() => new Map(ranked.map((g, i): [string, number] => [g.goalId, i])), [ranked]);
  const shown = visibleGoals(ranked, showArchived);
  const archivedCount = ranked.filter((g) => g.archived).length;

  /** The card's colour (UI-555: the goal's colour); goals from the eighth on use `nogoal` plus a pattern (UI-032). */
  const colourOf = (goal: GoalCard): { css: string; pattern: boolean } => {
    const rank = rankOf.get(goal.goalId) ?? 0;
    if (rank > 6) return { css: isHex(goal.color) ? goal.color : 'var(--pp-nogoal)', pattern: true };
    return { css: isHex(goal.color) ? goal.color : goalSeries(rank).colorVar, pattern: false };
  };
  const legend: LegendItem[] = [
    ...shown.map((goal) => {
      const colour = colourOf(goal);
      return { key: goal.goalId, label: colour.pattern ? `${goal.name} (pattern = goal 8 or later)` : goal.name, color: colour.css, pattern: colour.pattern };
    }),
    { key: 'nogoal', label: 'No goal', color: 'var(--pp-nogoal)' },
  ];

  const total = data ? data.goals.length + (data.noGoal.projectCount > 0 ? 1 : 0) : 0;

  let body;
  if (goals.isPending) body = <LoadingState area="goals" label="Loading the goals" />;
  else if (goals.isError && !data) body = <ErrorState area="goals" error={goals.error} onRetry={() => void goals.refetch()} />;
  else if (data && total === 0) {
    body = filtersActive
      ? <FilteredEmptyState area="goals" chips={activeChips({ ...filters, goal: [] }).map((chip) => ({ key: chip.key, label: chip.kind === 'q' ? `Text: ${chip.value}` : `${chip.kind}: ${(people.data ?? []).find((p) => p.id === chip.value)?.name ?? chip.value}` }))} onClear={() => setParams((current) => clearFilters(current))} />
      : <EmptyState area="goals" title="No goals yet">{writer ? <Link to="/settings/goals">Add goals in Settings</Link> : null}</EmptyState>;
  } else if (data) {
    body = (
      <>
        {archivedCount > 0 ? (
          <div className="g-controls">
            <label className="g-toggle">
              <input
                type="checkbox"
                checked={showArchived}
                data-testid="goals-input-archived"
                onChange={(event) => setParams((current) => {
                  const next = new URLSearchParams(current);
                  if (event.target.checked) next.set('archived', '1');
                  else next.delete('archived');
                  return next;
                }, { replace: true })}
              />
              <span>Show archived ({archivedCount})</span>
            </label>
          </div>
        ) : null}
        <Legend label="Goal colours" items={legend} testId="goals-legend" />
        <EditGroup><div className="g-grid" data-testid="goals-grid">
          {shown.map((goal) => {
            const colour = colourOf(goal);
            return (
              <Card
                key={goal.goalId}
                accent={colour.pattern ? 'var(--pp-nogoal)' : colour.css}
                testId={`goals-card-${goal.goalId}`}
                title={(
                  <span className="g-title">
                    <span className={colour.pattern ? 'swatch swatch-pattern' : 'swatch'} style={{ ['--swatch' as string]: colour.css }} aria-hidden="true" />
                    <span>{goal.name}</span>
                    {goal.archived ? <Chip>Archived</Chip> : null}
                  </span>
                )}
              >
                <Outcome goal={goal} record={writer ? records.data?.find((row) => row.id === goal.goalId) : undefined} />
                <Kpis count={goal.projectCount} scope={scopeText(goal.sizeDays, scope)} milestone={nextMilestoneText(goal, today)} atRisk={goal.atRisk} />
                <ProjectList projects={goal.projects} area={goal.goalId} />
              </Card>
            );
          })}
          {data.noGoal.projectCount > 0 ? (
            <Card title="No goal" accent="var(--pp-nogoal)" testId="goals-card-nogoal">
              <p className="g-outcome">{projectCountText(data.noGoal.projectCount)} {data.noGoal.projectCount === 1 ? 'serves' : 'serve'} no goal.</p>
              <ProjectList projects={data.noGoal.projects} area="nogoal" />
            </Card>
          ) : null}
        </div></EditGroup>
        {!goals.isFetching && !goals.isPlaceholderData ? <span className="sr-only" data-testid="goals-ready" /> : null}
      </>
    );
  }

  return (
    <section data-testid="goals-section-page">
      <PageTitle>Goals</PageTitle>
      <div id="filters" tabIndex={-1}>
        <FilterBar kinds={['person', 'group', 'lifecycle', 'q']} />
      </div>
      {goals.isError && data ? <ErrorState area="goals" error={goals.error} onRetry={() => void goals.refetch()} /> : null}
      {body}
      <UnsavedGuard />
    </section>
  );
}
