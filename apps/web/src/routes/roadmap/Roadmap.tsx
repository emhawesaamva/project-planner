// P6a: the Roadmap screen at `/roadmap` (UI-4.2), the dashboard tab Gantt. Data comes from `plan.roadmap` through the
// generated client; the URL holds the filters (UI-110), `zoom`, `from`/`to` and `open`. OWN-D18: the chart is the only view (a `view`
// parameter is ignored) and the page has no text search (a `q` is ignored and never sent to the API). Not built here: dependency arrows,
// colour modes and the people-clash overlay (dropped, OWN-D138). The only data entry is the action menu of a milestone or deadline mark (OWN-D125,
// `MarkMenu.tsx`), the people of a project (OWN-D142, `PeoplePanel.tsx`) and the start date of a project, by its bar (OWN-D143, `MoveStrip.tsx`).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Banner, Button, EmptyState, ErrorState, FilterBar, FilteredEmptyState, Legend, LoadingState, PageTitle, Popover, activeChips, clearFilters, parseFilters, withoutText } from '../../components/index.ts';
import type { LegendItem } from '../../components/index.ts';
import { useGoalOptions, usePeopleOptions, useSession, useSettings } from '../../api/queries.ts';
import { usePrefs } from '../../shell/prefs.ts';
import { goalSeries } from '../../styles/tokens.ts';
import { addDays } from '@pp/engine';
import { Chart } from './Chart.tsx';
import type { ScrollTarget } from './Chart.tsx';
import { useRoadmap } from './queries.ts';
import { MIN_CONTENT_WIDTH, PX_PER_DAY, ZOOMS, chartRange, chunksFor, extendRange, fillRange, fitWindowDays, fitZoom, labelWidth, parseRange, parseZoom, rangeOfMonths } from './gantt.ts';
import type { RoadmapProject, Zoom } from './gantt.ts';
import { NewProjectButton } from '../projects/NewProject.tsx';
import { UnsavedGuard, useQuickWrite } from '../../components/entry/index.ts';
import { canWriteWaits } from '../project/waitForm.ts';
import { MarkMenu, markStatusFailure } from './MarkMenu.tsx';
import type { OpenMark } from './MarkMenu.tsx';
import { PeoplePanel } from './PeoplePanel.tsx';
import { MoveStrip } from './MoveStrip.tsx';
import type { StripState } from './MoveStrip.tsx';
import { moveSaid } from './barMove.ts';
import type { BarMove } from './barMove.ts';
import { dropMark, heldMark } from './returnMark.ts';
import './roadmap.css';

const NO_STRIP: StripState = { pending: false, refused: false };
const ZOOM_LABEL: Record<Zoom, string> = { week: 'Week', month: 'Month', quarter: 'Quarter' };

const MARKS: { glyph: string; text: string; key: string }[] = [
  { key: 'milestone', glyph: '◆', text: 'milestone' },
  { key: 'milestone-calculated', glyph: '◇', text: 'calculated milestone, dotted outline (no date entered; worked out from the tasks)' },
  { key: 'deadline', glyph: '⚑', text: 'deadline' },
  { key: 'window', glyph: '▒', text: 'calendar window' },
  { key: 'unscheduled', glyph: '▨', text: 'no schedule' },
  { key: 'wait', glyph: '▧', text: 'no work planned (a wait, or after the work is done)' },
  { key: 'offwindow', glyph: '◀ ▶', text: 'off-window' },
];

export function RoadmapPage() {
  const [params, setSearchParams] = useSearchParams();
  // react-router's functional updater reads the params of the render that created it, so a scroll-driven range write that
  // still holds the previous render would drop a `zoom` written a moment earlier (P06-AC-05 flake). history.pushState is
  // synchronous, so the live location is always the newest URL; every write here starts from it.
  const setParams = useCallback((update: (current: URLSearchParams) => URLSearchParams, options?: { replace?: boolean }) => {
    setSearchParams(update(new URLSearchParams(window.location.search)), options);
  }, [setSearchParams]);
  const filters = withoutText(parseFilters(params)); // OWN-D18: no text search here, so a `q` in the URL is ignored
  const zoom = parseZoom(params.get('zoom'));
  const { range: urlRange, invalid } = parseRange(params.get('from'), params.get('to'));
  const openParam = params.get('open') ?? '';
  const expanded = useMemo(() => new Set(openParam.split(',').filter(Boolean)), [openParam]);

  const roadmap = useRoadmap(urlRange, filters);
  const settings = useSettings();
  const goals = useGoalOptions();
  const people = usePeopleOptions();
  const prefs = usePrefs();
  const session = useSession();
  // OWN-D125: held here and not in the menu, so that the line of a refused write is measured with the page (the chart fills what is left)
  const status = useQuickWrite(markStatusFailure);
  const [openMark, setOpenMark] = useState<OpenMark | null>(null);
  const canWrite = canWriteWaits(session.data);
  const [peopleOf, setPeopleOf] = useState<{ project: RoadmapProject; trigger: HTMLElement } | null>(null); // OWN-D142
  // R3-DRAG (OWN-D143): the bar that was moved and is not saved, what its strip is doing, and what a screen reader hears of it
  const [move, setMove] = useState<BarMove | null>(null);
  const [strip, setStrip] = useState<StripState>(NO_STRIP);
  const [said, setSaid] = useState('');
  const putBar = (next: BarMove | null) => {
    const words = moveSaid(move, next);
    if (words !== null) setSaid(words);
    setStrip(NO_STRIP);
    setMove(next);
  };
  const filtersActive = activeChips(filters).length > 0;

  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [scrollTarget, setScrollTarget] = useState<ScrollTarget | null>(null);
  const nonce = useRef(0);
  const requestScroll = useCallback((date: string) => { nonce.current += 1; setScrollTarget({ date, nonce: nonce.current }); }, []);

  // The chart box fills the viewport below its own top edge (UI-232, legacy `sizeGantt`); the page does not scroll past it.
  // On the narrow layout the navigation is a bar fixed to the bottom of the window: the chart stops above it, so its last rows and its
  // horizontal scrollbar are never under the bar.
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [height, setHeight] = useState(520);
  useLayoutEffect(() => {
    const measure = () => {
      const top = (wrapRef.current?.getBoundingClientRect().top ?? 0) + window.scrollY;
      const rail = document.getElementById('main-nav');
      const bar = rail && window.getComputedStyle(rail).position === 'fixed' ? rail.getBoundingClientRect().height : 0;
      setHeight(Math.max(320, Math.floor(window.innerHeight - top - bar - (bar > 0 ? 8 : 24))));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  });

  const nameContext = useMemo(() => ({
    today: roadmap.data?.today ?? '1970-01-01',
    people: new Map((people.data ?? []).map((p) => [p.id, p.name])),
    goals: new Map((goals.data ?? []).map((g) => [g.id, g.name])),
  }), [roadmap.data?.today, people.data, goals.data]);
  const orderedGoals = useMemo(() => [...(goals.data ?? [])].sort((a, b) => a.sortOrder - b.sortOrder), [goals.data]);
  const goalOrder = useMemo(() => new Map(orderedGoals.map((g, i) => [g.id, i])), [orderedGoals]);
  const infoContext = useMemo(() => ({ units: prefs.units ?? settings.data?.unitDisplay ?? 'days', hoursPerDay: settings.data?.hoursPerDay ?? 7.5 }), [prefs.units, settings.data?.unitDisplay, settings.data?.hoursPerDay]);

  const data = roadmap.data?.data;
  const displayed = data ? rangeOfMonths(data.months) : null;
  const loadingSide: 'left' | 'right' | null = roadmap.isPlaceholderData && urlRange && displayed ? (urlRange.to > displayed.to ? 'right' : urlRange.from < displayed.from ? 'left' : null) : null;

  /** The keyboard goes back to the control that opened the panel; when its row is no longer drawn, to the chart. */
  const closePeople = () => {
    const from = peopleOf;
    setPeopleOf(null);
    const button = from?.trigger.isConnected ? from.trigger : scrollerRef.current?.querySelector<HTMLElement>(`[data-testid="roadmap-people-${from?.project.key ?? ''}"]`);
    (button ?? scrollerRef.current)?.focus();
  };
  const peopleRow = data?.rows.find((row) => row.type === 'project' && row.project.key === peopleOf?.project.key);

  const movedRow = data?.rows.find((row) => row.type === 'project' && row.project.key === move?.project.key);
  /** The keyboard goes back to the bar (the name of its row, else the chart), unless the user has taken it elsewhere. */
  const closeMove = (saved: boolean) => {
    if (move === null) return;
    const { key } = move.project;
    if (saved) { setSaid(''); setStrip(NO_STRIP); setMove(null); } else putBar(null); // the toast says a saved move
    setTimeout(() => {
      const active = document.activeElement;
      if (active !== null && active !== document.body) return;
      const el = scrollerRef.current;
      (el?.querySelector<HTMLElement>(`[data-testid="roadmap-bar-${key}"]`) ?? el?.querySelector<HTMLElement>(`[data-testid="roadmap-label-${key}"]`) ?? el)?.focus({ preventScroll: move.by === 'pointer' });
    }, 0);
  };

  // S06-4: Back from a page that was opened with a mark's menu puts the keyboard on that mark again (the shell leaves the heading alone then)
  const drawn = Boolean(data);
  useEffect(() => {
    const mark = drawn ? heldMark(window.history.state) : null;
    if (mark === null) return;
    dropMark();
    const el = scrollerRef.current;
    (el?.querySelector<HTMLElement>(`[data-testid="${mark}"]`) ?? el)?.focus();
  }, [drawn]);

  const setParam = (name: string, value: string | null, replace = false) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (value === null) next.delete(name);
    else next.set(name, value);
    return next;
  }, { replace });

  const onEdge = (side: 'left' | 'right') => {
    if (roadmap.isFetching || !displayed) return;
    const next = extendRange(displayed, side);
    setParams((current) => {
      const copy = new URLSearchParams(current);
      copy.set('from', next.from);
      copy.set('to', next.to);
      return copy;
    }, { replace: true });
  };

  // UI-231: no empty track on the right. Quarter zoom shows 12 months in about 580 px, so the range grows to the viewport.
  useEffect(() => {
    const el = scrollerRef.current;
    if (!displayed || !el || roadmap.isFetching) return;
    const next = fillRange(displayed, zoom, el.clientWidth - labelWidth(el));
    if (next.to === displayed.to) return;
    setParams((current) => {
      const copy = new URLSearchParams(current);
      copy.set('from', next.from);
      copy.set('to', next.to);
      return copy;
    }, { replace: true });
  });

  // UI-231: the toolbar arrows move one view-width. When fewer months than that are loaded in the direction, the missing
  // chunks are requested at once and the scroll follows when they arrive (a pan never stops short at the loaded edge).
  const pan = (direction: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el || !data || !displayed) return;
    const distance = Math.max(el.clientWidth - labelWidth(el), 200);
    const room = direction === 1 ? el.scrollWidth - el.clientWidth - el.scrollLeft : el.scrollLeft;
    if (distance <= room) {
      el.scrollBy({ left: direction * distance });
      return;
    }
    if (roadmap.isFetching) return;
    const range = chartRange(data.months);
    const targetDate = addDays(range.startDate, Math.round((el.scrollLeft + direction * distance) / PX_PER_DAY[zoom]));
    let next = displayed;
    for (let i = 0; i < chunksFor(distance - Math.max(room, 0), zoom); i += 1) next = extendRange(next, direction === 1 ? 'right' : 'left');
    setParams((current) => {
      const copy = new URLSearchParams(current);
      copy.set('from', next.from);
      copy.set('to', next.to);
      return copy;
    }, { replace: true });
    requestScroll(targetDate);
  };

  const goToday = () => {
    // UC-43: Today replaces the history entry (as a pan does): with no range in the URL a push would add a second, identical entry
    setParams((current) => {
      const copy = new URLSearchParams(current);
      copy.delete('from');
      copy.delete('to');
      return copy;
    }, { replace: true });
    if (roadmap.data) requestScroll(roadmap.data.today);
  };

  const fit = () => {
    if (!data || !scrollerRef.current) return;
    const range = chartRange(data.months);
    const available = Math.max(scrollerRef.current.clientWidth, MIN_CONTENT_WIDTH) - labelWidth(scrollerRef.current);
    setParam('zoom', fitZoom(fitWindowDays(data.months), available));
    requestScroll(range.startDate);
  };

  const toggle = (key: string) => {
    const next = new Set(expanded);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setParam('open', next.size > 0 ? [...next].join(',') : null, true);
  };

  const legend: LegendItem[] = [
    ...orderedGoals.filter((g) => !g.archived).map((g) => {
      const index = goalOrder.get(g.id) ?? 0;
      const series = goalSeries(index);
      return { key: g.id, label: index > 6 ? `${g.name} (pattern = goal 8 or later)` : g.name, color: series.colorVar, pattern: series.pattern };
    }),
    { key: 'nogoal', label: 'No goal', color: 'var(--pp-nogoal)' },
  ];

  const projectCount = data ? data.rows.filter((row) => row.type === 'project').length : 0;
  const chartShown = Boolean(data) && projectCount > 0;

  // OWN-D18: the legends live in one panel behind a button: the goal colours first, then the marks.
  const legendButton = (
    <Popover align="end" trigger="Legend" triggerSize="sm" triggerTestId="roadmap-button-legend" testId="roadmap-legend-panel" panelLabel="Legend">
      <div className="legend-body">
        <p className="legend-caption">Bar colour = first goal</p>
        <Legend label="Bar colour = first goal" items={legend} testId="roadmap-legend-goals" />
        <p className="legend-caption">Marks</p>
        <ul className="legend gantt-marks" aria-label="Marks" data-testid="roadmap-legend-marks">
          {MARKS.map((mark) => <li key={mark.key}><span aria-hidden="true">{mark.glyph}</span> <span>{mark.text}</span></li>)}
        </ul>
      </div>
    </Popover>
  );

  let body;
  if (roadmap.isPending) body = <LoadingState area="roadmap" label="Loading the roadmap" />;
  else if (roadmap.isError && !data) body = <ErrorState area="roadmap" error={roadmap.error} onRetry={() => void roadmap.refetch()} />;
  else if (data && projectCount === 0) {
    const names = new Map<string, string>([...(goals.data ?? []).map((g): [string, string] => [g.id, g.name]), ...(people.data ?? []).map((p): [string, string] => [p.id, p.name])]);
    body = filtersActive
      ? <FilteredEmptyState area="roadmap" chips={activeChips(filters).map((chip) => ({ key: chip.key, label: `${chip.kind}: ${names.get(chip.value) ?? chip.value}` }))} onClear={() => setParams((current) => clearFilters(current))} />
      : <EmptyState area="roadmap" title="No projects in the plan yet" action={<NewProjectButton testId="roadmap-empty-new" guard />} />;
  } else if (data) {
    body = (
      <>
        {status.error ? <p role="alert" className="field-error" data-testid="roadmap-mark-error">{status.error}</p> : null}
        <div ref={wrapRef}>
          <Chart
            data={data}
            zoom={zoom}
            expanded={expanded}
            onToggle={toggle}
            filtersActive={filtersActive}
            info={infoContext}
            names={nameContext}
            goalOrder={goalOrder}
            scrollerRef={scrollerRef}
            onEdge={onEdge}
            loadingSide={loadingSide}
            scrollTarget={scrollTarget}
            onZoom={(next) => setParam('zoom', next)}
            height={height}
            menuFor={openMark}
            onMark={(mark) => { if (!status.isBusy(mark.id)) setOpenMark(mark); }}
            onPeople={canWrite ? (project, trigger) => setPeopleOf({ project, trigger }) : undefined}
            move={move}
            atServer={strip.refused}
            onMove={canWrite && !strip.pending ? putBar : undefined}
          />
        </div>
        <MarkMenu
          data={data}
          open={openMark}
          onClose={() => setOpenMark(null)}
          canWrite={canWrite}
          dates={{ today: data.today, fiscalYearStartMonth: settings.data?.fiscalYearStartMonth ?? 1 }}
          status={status}
          scrollerRef={scrollerRef}
        />
        <p role="status" className="sr-only" data-testid="roadmap-move-said">{said}</p>
        {move?.phase === 'confirm' ? <MoveStrip key={`${move.project.key} ${move.to}`} move={move} now={movedRow?.type === 'project' ? movedRow.project : null} scrollerRef={scrollerRef} onState={setStrip} onClose={closeMove} /> : null}
        {!roadmap.isFetching && !roadmap.isPlaceholderData ? <span className="sr-only" data-testid="roadmap-ready" /> : null}
      </>
    );
  }

  // One toolbar row (OWN-D18): the time-frame controls on the left, the filter buttons and the Legend button on the right.
  const toolbar = (
    <div className="gantt-toolbar" data-testid="roadmap-toolbar">
      {chartShown ? (
        <div className="gantt-timeframe" role="toolbar" aria-label="Time frame" data-testid="roadmap-timeframe">
          <div role="group" aria-label="Zoom" className="gantt-toolgroup">
            {ZOOMS.map((z) => (
              <Button key={z} size="sm" variant={z === zoom ? 'primary' : 'secondary'} aria-pressed={z === zoom} testId={`roadmap-button-zoom-${z}`} onClick={() => setParam('zoom', z)}>{ZOOM_LABEL[z]}</Button>
            ))}
          </div>
          <div className="gantt-toolgroup">
            <div role="group" aria-label="Pan" className="gantt-toolgroup">
              <Button size="sm" aria-label="Pan left" title="Pan left" testId="roadmap-button-pan-left" onClick={() => pan(-1)}><span aria-hidden="true">◀</span></Button>
              <Button size="sm" testId="roadmap-button-today" onClick={goToday}>Today</Button>
              <Button size="sm" aria-label="Pan right" title="Pan right" testId="roadmap-button-pan-right" onClick={() => pan(1)}><span aria-hidden="true">▶</span></Button>
            </div>
            <Button size="sm" testId="roadmap-button-fit" onClick={fit}>Fit</Button>
          </div>
        </div>
      ) : null}
      <div id="filters" tabIndex={-1} className="gantt-filters" data-testid="roadmap-filters">
        <FilterBar compact clearTestId="roadmap-button-clear-filters" trailing={legendButton} />
      </div>
    </div>
  );

  // outside the chart's own part of the page: a filter that leaves no row (the last person of `?person=` removed) must not close it
  const peoplePanel = canWrite && peopleOf ? (
    <>
      <PeoplePanel key={peopleOf.project.key} project={peopleRow?.type === 'project' ? peopleRow.project : peopleOf.project} onClose={closePeople} />
      {chartShown ? null : <UnsavedGuard />}{/* with a chart it is `MarkMenu` that holds the one guard of the page */}
    </>
  ) : null;

  return (
    <section data-testid="roadmap-section-page">
      <PageTitle visuallyHidden>Roadmap</PageTitle>
      {invalid ? <Banner tone="warn" testId="roadmap-banner-range">That range isn&apos;t valid — showing the default</Banner> : null}
      {roadmap.isError && data ? <ErrorState area="roadmap" error={roadmap.error} onRetry={() => void roadmap.refetch()} /> : null}
      {toolbar}
      {body}
      {peoplePanel}
    </section>
  );
}
