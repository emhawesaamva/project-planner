// P7: the Load screen at `/people` (UI-460, UI 4.5), the dashboard tab Resources, read-only: the utilisation chart above the load
// table, the drawer of a cell, the "No one allocated" list below. Data comes from `plan.load` through the generated
// client; the URL holds the filters (UI-110), the optional `from`/`to` month range (OWN-D55: no `kinds` filter on this screen; an old `?kinds=` is ignored). The server decides every
// figure and band. OWN-D132 (OWN-D124): the owner and a planner open a person's capacity from the row header; while it is edited the table shows the
// figures of the server's preview. OWN-D141: the same for an allocation changed in the drawer. Not built here: the quarter grain (R4-QGRAIN).
import { useCallback, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Banner, Button, EmptyState, ErrorState, FilterBar, FilteredEmptyState, Legend, LoadingState, PageTitle, activeChips, clearFilters, parseFilters } from '../../components/index.ts';
import type { LegendItem } from '../../components/index.ts';
import { useGoalOptions, usePeopleOptions, useSession, useSettings } from '../../api/queries.ts';
import { UnsavedGuard, leaveEdit, useOpenerFocus } from '../../components/entry/index.ts';
import type { PreviewData } from '../../components/entry/index.ts';
import { canPlan } from '../settings/settings.ts';
import { CapacityDialog } from '../team/CapacityDialog.tsx';
import { overlayOf } from '../team/capacityForm.ts';
import type { LoadImpact } from '../team/capacityForm.ts';
import { usePrefs } from '../../shell/prefs.ts';
import { parseRange } from '../roadmap/gantt.ts';
import { Heatmap } from './Heatmap.tsx';
import { UtilisationChart } from './UtilisationChart.tsx';
import { barSummaries, cellKey, chartCaption, coveredRange, leavesOut, legendBands, panRange } from './load.ts';
import { useLoad, useProjectNames } from './queries.ts';
import './load.css';

/** The Capacity dialog opens at the top of the window: the table is brought to the bottom of it, whole when it fits in half the window, else up to the person's row. */
function showUnderDialog(trigger: HTMLElement): void {
  const table = trigger.closest('table');
  const whole = table !== null && table.offsetHeight < window.innerHeight / 2;
  (whole ? table : trigger.closest('tr'))?.scrollIntoView({ block: 'end' });
}

function NoOneAllocated({ ids }: { ids: readonly string[] }) {
  const names = useProjectNames(ids);
  if (ids.length === 0) return null;
  return (
    <p className="load-unowned" data-testid="load-no-one-allocated">
      <strong>No one allocated:</strong>{' '}
      {ids.map((id, i) => {
        const project = names.data?.get(id);
        return (
          <span key={id}>
            {i > 0 ? ', ' : ''}
            {project ? <Link to={`/projects/${project.key}`} data-testid={`load-unowned-${project.key}`}>{project.title}</Link> : <span className="muted">{names.isError ? 'a project' : '…'}</span>}
          </span>
        );
      })}
    </p>
  );
}

export function LoadPage() {
  const [params, setParams] = useSearchParams();
  const filters = parseFilters(params);
  const filtersActive = activeChips(filters).length > 0;
  const { range, invalid } = parseRange(params.get('from'), params.get('to'));
  const [selected, setSelected] = useState<string | null>(null);

  // OWN-D132: whose capacity is being edited, and the load the edit would give
  const [person, setPerson] = useState<{ id: string; name: string } | null>(null);
  const [impact, setImpact] = useState<LoadImpact | null>(null);
  const onAllocation = useCallback((data: PreviewData | null) => setImpact(data?.impact?.load ?? null), []); // OWN-D141
  // UC-38: a refused save is said in the drawer of its cell, so nothing takes that cell away before the server has answered
  const saving = useRef(0);
  const leave = (go: () => void) => { if (saving.current === 0) leaveEdit(go); };
  const top = useRef<HTMLDivElement>(null);
  const remember = useOpenerFocus(person !== null, top);
  const writer = canPlan(useSession().data);

  const load = useLoad(filters, range);
  const settings = useSettings();
  const goals = useGoalOptions();
  const people = usePeopleOptions();
  const prefs = usePrefs();
  const units = useMemo(() => ({ units: prefs.units ?? settings.data?.unitDisplay ?? 'days', hoursPerDay: settings.data?.hoursPerDay ?? 7.5 }), [prefs.units, settings.data?.unitDisplay, settings.data?.hoursPerDay]);

  const data = load.data?.data;
  // Panning starts from the range asked for (the URL), which is ahead of the answer while a month chunk loads; the response's months only decide it for the default window.
  const covered = range ?? (data ? coveredRange(data) : null);
  const bars = useMemo(() => (data ? barSummaries(data) : []), [data]);
  // the preview counts every project: a table that leaves projects out keeps its own figures
  const view = { months: (data?.months ?? []).map((month) => month.ym), filtered: activeChips(filters).some((chip) => chip.kind !== 'person') };
  const legend: LegendItem[] = legendBands(data?.bands ?? []).map((item) => ({ key: item.band, label: item.label, color: item.color }));

  // Every write starts from the live URL (R1P6A-D8): react-router's updater is handed the params of the render that made it, and a second click
  // before the first navigation has rendered would otherwise pan from the old range.
  const write = (change: (copy: URLSearchParams) => void, replace = false) => {
    const copy = new URLSearchParams(window.location.search);
    change(copy);
    setParams(copy, { replace });
  };
  const setRange = (next: { from: string; to: string } | null) => {
    if (saving.current > 0) return;
    write((copy) => { if (next) { copy.set('from', next.from); copy.set('to', next.to); } else { copy.delete('from'); copy.delete('to'); } });
  };
  const pan = (direction: -1 | 1) => {
    const live = new URLSearchParams(window.location.search);
    const asked = parseRange(live.get('from'), live.get('to')).range ?? covered;
    if (asked) setRange(panRange(asked, direction));
  };

  const names = new Map<string, string>([...(goals.data ?? []).map((g): [string, string] => [g.id, g.name]), ...(people.data ?? []).map((p): [string, string] => [p.id, p.name])]);
  const emptyState = filtersActive
    ? <FilteredEmptyState area="load" chips={activeChips(filters).map((chip) => ({ key: chip.key, label: chip.kind === 'q' ? `Text: ${chip.value}` : `${chip.kind}: ${names.get(chip.value) ?? chip.value}` }))} onClear={() => setParams((current) => { return clearFilters(current); })} />
    : <EmptyState area="load" title="No one is allocated to any project yet" />;

  let body;
  if (load.isPending) body = <LoadingState area="load" label="Loading the load" />;
  else if (load.isError && !data) body = <ErrorState area="load" error={load.error} onRetry={() => void load.refetch()} />;
  else if (data) {
    body = (
      <>
        <div className="load-controls" role="toolbar" aria-label="Month range" data-testid="load-toolbar">
          <div className="load-group" role="group" aria-label="Move by months">
            <Button size="sm" aria-label="Earlier months" title="Earlier months" testId="load-button-earlier" disabled={!covered} onClick={() => pan(-1)}><span aria-hidden="true">◀</span></Button>
            <Button size="sm" aria-label="Later months" title="Later months" testId="load-button-later" disabled={!covered} onClick={() => pan(1)}><span aria-hidden="true">▶</span></Button>
            <Button size="sm" variant={range === null ? 'primary' : 'secondary'} aria-pressed={range === null} testId="load-button-window" onClick={() => setRange(null)}>Window</Button>
          </div>
        </div>
        {data.rows.length === 0 ? emptyState : (
          <>
            <UtilisationChart bars={bars} caption={chartCaption(load.data?.somePeople, leavesOut(data))} units={units} selected={selected} onSelect={setSelected} />
            <div className="load-legend">
              <Legend label="Load bands" items={legend} testId="load-legend" />
            </div>
            {leavesOut(data) ? <p className="load-legend-note" data-testid="load-filter-note">The numbers are for the projects shown. The colours and the count of people over 110% are for all of each person&apos;s work.</p> : null}
            <Heatmap data={data} today={load.data?.today ?? null} highlight={selected} units={units}
              view={view} writer={writer} onPreview={onAllocation} leave={leave} saving={saving}
              preview={overlayOf(impact, view, cellKey)}
              onCapacity={writer ? (row, trigger) => leave(() => {
                remember(trigger);
                showUnderDialog(trigger);
                setPerson({ id: row.personId, name: row.name });
              }) : undefined}
            />
          </>
        )}
        <NoOneAllocated ids={data.unownedProjectIds} />
        {/* OWN-D51: no "capacity is not set" note: an unset capacity counts as 100 % */}
        {!load.isFetching && !load.isPlaceholderData ? <span className="sr-only" data-testid="load-ready" /> : null}
      </>
    );
  }

  return (
    <section data-testid="load-section-page">
      <PageTitle>People</PageTitle>{/* OWN-D56: the Load screen is titled People */}
      {invalid ? <Banner tone="warn" testId="load-banner-range">That range isn&apos;t valid — showing the default</Banner> : null}
      <div id="filters" ref={top} tabIndex={-1}>
        <FilterBar result={data ? { shown: data.rows.length, total: data.rows.length, noun: data.rows.length === 1 ? 'person' : 'people' } : undefined} />
      </div>
      {load.isError && data ? <ErrorState area="load" error={load.error} onRetry={() => void load.refetch()} /> : null}
      {body}
      {writer ? (
        <>
          <UnsavedGuard view />{/* another month or filter may take the drawer's cell away */}
          <CapacityDialog person={person} onClose={() => setPerson(null)} view={view} onPreview={setImpact} />
        </>
      ) : null}
    </section>
  );
}
