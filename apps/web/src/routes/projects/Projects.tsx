// R1-PROJECTS: the Projects screen at `/projects` (UI 4.3, UI-300..UI-306). Two layouts of one data set: the Cards
// view (the dashboard tab Projects, the default) and the table (the Obsidian view `projects-dashboard.base` as the preset
// "Legacy Bases view"). In-plan rows come from `plan.projects`; the Closed box adds `projects.list` rows (Projects only, OWN-D117). The
// shared filter bar carries the filters (UI-110..112); every other URL write starts from `window.location.search` (R1P6A-D8).
// OWN-D112 (R2-PROJECTS): for the owner and a planner the screen has New project, the status menu, cells edited in place and, on Projects only, bulk edit,
// the closure and Delete (the owner). Every dialog is mounted here, not in a row or a card: the row may be gone when its write is done.
// Not built here: any rank control (OWN-D24, OWN-D93), the hover card, the context menu, Copy as Markdown and the explain popovers (later releases).
import { useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Button, EmptyState, ErrorState, FilterBar, FilteredEmptyState, Legend, LoadingState, PageTitle, Popover, activeChips, clearFilters, parseFilters } from '../../components/index.ts';
import type { LegendItem, SortState } from '../../components/index.ts';
import { isUnfiltered } from '../../components/filters.ts';
import { useGoalOptions, useGroupOptions, usePeopleOptions, useSession, useSettings, useToday } from '../../api/queries.ts';
import { usePrefs } from '../../shell/prefs.ts';
import { goalSeries } from '../../styles/tokens.ts';
import { UnsavedGuard, useOpenerFocus } from '../../components/entry/index.ts';
import { useFieldContext } from '../project/ProjectEdit.tsx';
import { ClosureDialog, StatusChangeDialog } from '../project/StatusChange.tsx';
import { canWriteWaits } from '../project/waitForm.ts';
import type { Status } from '../project/statusInfo.ts';
import { BulkBar, BulkDialog } from './BulkEdit.tsx';
import { DeleteProjectDialog } from './DeleteProject.tsx';
import { NewProjectButton } from './NewProject.tsx';
import { ShiftDialog } from '../fluent/ShiftDialog.tsx';
import { useSelection } from './cells.tsx';
import type { RowActions } from './cells.tsx';
import { ProjectCards } from './Cards.tsx';
import { ProjectsTable } from './Table.tsx';
import type { GoalInfo } from './Table.tsx';
import { usePlanProjects, useListedProjects, useUnfilteredTotal } from './queries.ts';
import { CLOSED_LIFECYCLES, COLUMN_KEYS, COLUMN_LABEL, DEFAULT_COLUMNS, GROUP_BYS, GROUP_BY_LABEL, IN_PLAN_LIFECYCLES, PERIODS, PERIOD_EMPTY, PERIOD_LABEL, PRESETS, PRESET_LABEL, cutNote, effectiveColumns, fromListedRow, fromPlanRow, inPeriod, matchesListFilters, orderRows, parseCollapsed, parseColumns, parseFlags, parseGroupBy, parsePeriod, parsePreset, parseSort, parseView, presetSort, requestPlan, sortParam, toggleCollapsed } from './projects.ts';
import type { ColumnKey, GroupBy, Period, Preset, ProjectRow, ScopeContext, View } from './projects.ts';
import './projects.css';

const COLS_STORAGE = 'pp.projectsCols';

function storedColumns(): ColumnKey[] | null {
  try {
    return parseColumns(window.localStorage.getItem(COLS_STORAGE));
  } catch {
    return null; // storage blocked: the choice then lasts for the page only (UI-914)
  }
}
function storeColumns(keys: ColumnKey[] | null): void {
  try {
    if (keys) window.localStorage.setItem(COLS_STORAGE, keys.join(','));
    else window.localStorage.removeItem(COLS_STORAGE);
  } catch {
    // see storedColumns()
  }
}

/** OWN-D112: the dialog that is open. It holds the key and the title, not the row: the list may be read again under it. */
type OpenDialog = { kind: 'status'; key: string; title: string; to: Status } | { kind: 'closure' | 'delete'; key: string } | { kind: 'bulk' | 'shift' };

/** Every write starts from the live URL (R1P6A-D8, QA-STAB-D7): react-router's updater is handed the params of the render that made it. */
function useLiveParams() {
  const [params, setParams] = useSearchParams();
  const write = (change: (next: URLSearchParams) => void, replace = false) => {
    const next = new URLSearchParams(window.location.search);
    change(next);
    setParams(next, { replace });
  };
  return { params, write };
}

/** `home` (OWN-D100, OWN-D101): the same screen as Home at `/`: ungrouped by default, with Goal, Group and the People rate inside the expanded card. */
export function ProjectsPage({ home = false }: { home?: boolean } = {}) {
  const { params, write } = useLiveParams();
  const [, setParams] = useSearchParams();
  const filters = parseFilters(params);
  const view: View = parseView(params.get('view'));
  const groupBy: GroupBy = parseGroupBy(params.get('groupBy'), view, home);
  const preset: Preset = parsePreset(params.get('preset'));
  const period: Period = parsePeriod(params.get('when')); // OWN-D102: Home only; `view` in the URL is already the layout
  const today = useToday(home);
  const flags = parseFlags(params, home);
  const open = useMemo(() => new Set((params.get('open') ?? '').split(',').filter(Boolean)), [params]);
  // UC-45: which group headings are closed is in the URL (`collapsed`), so a reload, Back and a shared link keep them closed
  const collapsedParam = params.get('collapsed');
  const collapsed = useMemo(() => parseCollapsed(collapsedParam), [collapsedParam]);

  const goals = useGoalOptions();
  const groups = useGroupOptions();
  const people = usePeopleOptions();
  const settings = useSettings();
  const prefs = usePrefs();

  const requests = requestPlan(filters, flags);
  const plan = usePlanProjects(requests.plan);
  const listed = useListedProjects(requests.list);
  const filtersActive = !isUnfiltered(filters);
  // the unfiltered total covers what the view can show: the chips' sources plus any closed lifecycle the filter names
  const namedClosed = filters.lifecycle.filter((value) => CLOSED_LIFECYCLES.includes(value));
  const scopeList = [...new Set(flags.closed ? CLOSED_LIFECYCLES : namedClosed)];
  const total = useUnfilteredTotal(filtersActive, scopeList.length > 0 ? scopeList.join(',') : null);

  const goalList = useMemo(() => [...(goals.data ?? [])].sort((a, b) => a.sortOrder - b.sortOrder).map((goal) => ({ id: goal.id, name: goal.name })), [goals.data]);
  const goalInfo = useMemo(() => new Map(goalList.map((goal, rank): [string, GoalInfo] => [goal.id, { ...goal, rank }])), [goalList]);
  const scope: ScopeContext = useMemo(() => ({ units: prefs.units ?? settings.data?.unitDisplay ?? 'days', hoursPerDay: settings.data?.hoursPerDay ?? 7.5 }), [prefs.units, settings.data?.unitDisplay, settings.data?.hoursPerDay]);

  const allRows: ProjectRow[] = (() => {
    const planRows = requests.plan ? (plan.data ?? []).map(fromPlanRow) : [];
    const context = { people: listed.data?.people ?? new Map<string, string>(), stakeholders: listed.data?.stakeholders ?? new Set<string>(), groups: new Map((groups.data ?? []).map((group): [string, string] => [group.id, group.name])) };
    const listRows = requests.list ? (listed.data?.rows ?? []).map((row) => fromListedRow(row, context)).filter((row) => matchesListFilters(row, filters)) : [];
    return orderRows(planRows, listRows, groupBy);
  })();
  // OWN-D102: Home shows the projects under way and those starting in the chosen period
  const todayDate = today.data ?? null;
  const rows = home && todayDate !== null ? allRows.filter((row) => inPeriod(row, period, todayDate)) : allRows;

  // OWN-D112: what a reader who may write gets. The server stays the authority: a role that changed meanwhile is refused there.
  const session = useSession();
  const context = useFieldContext(scope);
  const canWrite = canWriteWaits(session.data);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const heading = useRef<HTMLDivElement>(null);
  const openedBy = useOpenerFocus(dialog !== null, heading); // a closed or deleted project takes its controls with it
  const openFrom = (opener: Element | null, next: OpenDialog) => { if (opener instanceof HTMLElement) openedBy(opener); setDialog(next); };
  const closeDialog = () => setDialog(null);
  const actions: RowActions | null = canWrite ? {
    context,
    onStatus: (row, to) => openFrom(document.activeElement, { kind: 'status', key: row.key, title: row.title, to }), // the menu has put the focus back on its button
    onClosure: (row, opener) => openFrom(opener, { kind: 'closure', key: row.key }),
    onDelete: !home && session.data?.user?.role === 'owner' ? (row, opener) => openFrom(opener, { kind: 'delete', key: row.key }) : null,
  } : null;
  const selection = useSelection(rows);
  const selecting = canWrite && !home && view === 'table' && preset !== 'legacy'; // the Legacy view keeps exactly its seven columns

  const urlColumns = parseColumns(params.get('cols'));
  const columns = effectiveColumns(preset, urlColumns, storedColumns());
  const sort: SortState | null = parseSort(params.get('sort'), columns) ?? presetSort(preset);

  const pending = (home && today.isPending) || (requests.plan !== null && plan.isPending) || (requests.list !== null && listed.isPending);
  const failed = (requests.plan !== null && plan.isError && !plan.data) ? plan : (requests.list !== null && listed.isError && !listed.data) ? listed : null;
  const settled = !pending && !plan.isFetching && !listed.isFetching && !plan.isPlaceholderData && !listed.isPlaceholderData;

  const names = new Map<string, string>([...goalList.map((g): [string, string] => [g.id, g.name]), ...(people.data ?? []).map((p): [string, string] => [p.id, p.name]), ...(groups.data ?? []).map((g): [string, string] => [g.id, g.name]), ['none', 'None']]);
  const chips = activeChips(filters).map((chip) => ({ key: chip.key, label: chip.kind === 'q' ? `Text: ${chip.value}` : `${chip.kind}: ${names.get(chip.value) ?? chip.value}` }));

  const legend: LegendItem[] = [
    ...(goals.data ?? []).filter((goal) => !goal.archived).sort((a, b) => a.sortOrder - b.sortOrder).map((goal) => {
      const series = goalSeries(goalInfo.get(goal.id)?.rank ?? null);
      return { key: goal.id, label: (goalInfo.get(goal.id)?.rank ?? 0) > 6 ? `${goal.name} (pattern = goal 8 or later)` : goal.name, color: series.colorVar, pattern: series.pattern };
    }),
    { key: 'nogoal', label: 'No goal', color: 'var(--pp-nogoal)' },
  ];

  const toggleIn = (set: ReadonlySet<string>, key: string): Set<string> => {
    const next = new Set(set);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  };
  const setOpen = (keys: string[]) => write((next) => { if (keys.length > 0) next.set('open', keys.join(',')); else next.delete('open'); }, true);
  const setFlag = (name: 'closed', on: boolean) => write((next) => {
    if (on) next.set(name, '1');
    else next.delete(name);
  });

  const toolbar = (
    <div className="projects-toolbar" role="group" aria-label="View options">
      <div className="projects-segment" role="group" aria-label="Layout">
        {(['cards', 'table'] as const).map((value) => (
          <Button key={value} size="sm" variant={view === value ? 'primary' : 'secondary'} aria-pressed={view === value} testId={`projects-view-${value}`} onClick={() => write((next) => { if (value === 'cards') next.delete('view'); else next.set('view', value); })}>
            {value === 'cards' ? 'Cards' : 'Table'}
          </Button>
        ))}
      </div>
      {home ? (
        <div className="field">
          <label htmlFor="projects-period">View</label>
          <select id="projects-period" data-testid="projects-select-period" value={period} onChange={(event) => write((next) => { if (event.target.value === 'now') next.delete('when'); else next.set('when', event.target.value); })}>
            {PERIODS.map((value) => <option key={value} value={value}>{PERIOD_LABEL[value]}</option>)}
          </select>
        </div>
      ) : null}
      <div className="field">
        <label htmlFor="projects-group-by">Group by</label>
        <select id="projects-group-by" data-testid="projects-select-groupby" value={groupBy} onChange={(event) => write((next) => { next.set('groupBy', event.target.value); next.delete('collapsed'); /* the keys belong to the old grouping */ })}>
          {GROUP_BYS.map((value) => <option key={value} value={value}>{GROUP_BY_LABEL[value]}</option>)}
        </select>
      </div>
      {view === 'table' ? (
        <div className="field">
          <label htmlFor="projects-preset">Preset</label>
          <select id="projects-preset" data-testid="projects-select-preset" value={preset} onChange={(event) => write((next) => { if (event.target.value === 'legacy') next.set('preset', 'legacy'); else next.delete('preset'); })}>
            {PRESETS.map((value) => <option key={value} value={value}>{PRESET_LABEL[value]}</option>)}
          </select>
        </div>
      ) : null}
      {view === 'table' && preset === 'default' ? (
        <Popover trigger="Columns" triggerLabel="Columns" triggerTestId="projects-button-columns" testId="projects-menu-columns" panelLabel="Columns">
          <fieldset className="menu-group">
            <legend>Columns</legend>
            {COLUMN_KEYS.map((key) => (
              <label key={key} className="menu-row">
                <input
                  type="checkbox"
                  data-testid={`projects-column-${key}`}
                  checked={columns.includes(key)}
                  disabled={columns.includes(key) && columns.length === 1}
                  onChange={() => {
                    // from the live state, not the render's: two quick toggles must both land (R1P6A-D8)
                    const live = effectiveColumns('default', parseColumns(new URLSearchParams(window.location.search).get('cols')), storedColumns());
                    const chosen = COLUMN_KEYS.filter((candidate) => (candidate === key ? !live.includes(key) : live.includes(candidate)));
                    storeColumns(chosen);
                    write((next) => { next.set('cols', chosen.join(',')); }, true);
                  }}
                />
                <span>{COLUMN_LABEL[key]}</span>
              </label>
            ))}
            <Button size="sm" variant="ghost" testId="projects-columns-reset" onClick={() => { storeColumns(null); write((next) => { next.delete('cols'); }, true); }} disabled={urlColumns === null && storedColumns() === null && columns.join() === DEFAULT_COLUMNS.join()}>Reset to the defaults</Button>
          </fieldset>
        </Popover>
      ) : null}
      {home ? null : (
        <label className="projects-check">
          <input type="checkbox" data-testid="projects-input-closed" checked={flags.closed} onChange={(event) => setFlag('closed', event.target.checked)} />
          <span>Closed</span>
        </label>
      )}
      {view === 'cards' && rows.length > 0 ? (
        <span className="projects-expand">
          <Button size="sm" testId="projects-expand-all" onClick={() => setOpen(rows.map((row) => row.key))}>Expand all</Button>
          <Button size="sm" testId="projects-collapse-all" onClick={() => setOpen([])}>Collapse all</Button>
        </span>
      ) : null}
    </div>
  );

  let body;
  if (pending) body = <LoadingState area="projects" label="Loading the projects" />;
  else if (failed) body = <ErrorState area="projects" error={failed.error} onRetry={() => void failed.refetch()} />;
  else if (rows.length === 0) {
    body = filtersActive || flags.closed
      ? <FilteredEmptyState area="projects" title="No projects match the filters." chips={chips} onClear={() => setParams(clearFilters(new URLSearchParams(window.location.search)))} />
      : <EmptyState area="projects" title={home && allRows.length > 0 ? PERIOD_EMPTY[period] : 'No projects yet'} action={canWrite ? <NewProjectButton testId="projects-empty-new" /> : null} />;
  } else if (view === 'table') {
    body = (
      <ProjectsTable
        rows={rows}
        columns={columns}
        sort={sort}
        onSortChange={(next) => write((nextParams) => { const value = sortParam(next); if (value && !(preset === 'legacy' && value === 'title')) nextParams.set('sort', value); else nextParams.delete('sort'); }, true)}
        groupBy={groupBy}
        collapsed={collapsed}
        onToggleGroup={(key) => write((next) => { const value = toggleCollapsed(next.get('collapsed'), key); if (value === null) next.delete('collapsed'); else next.set('collapsed', value); }, true)}
        goals={goalInfo}
        goalList={goalList}
        scope={scope}
        actions={actions}
        selection={selecting ? selection : null}
      />
    );
  } else {
    body = (
      <>
        <Legend label="Bar colour = first goal" items={legend} testId="projects-legend" />
        <p className="muted projects-legend-note">Bar colour = first goal</p>
        <ProjectCards rows={rows} groupBy={groupBy} goals={goalInfo} goalList={goalList} scope={scope} home={home} open={open} onToggleOpen={(key) => setOpen([...toggleIn(open, key)])} actions={actions} />
      </>
    );
  }

  const shown = rows.length;
  // UC-45: the closed projects are read up to a cap; when the server has more, the page says so in place of a silent stop
  const cut = requests.list !== null ? cutNote(listed.data?.truncated === true, listed.data?.rows.length ?? 0) : null;
  const count = total.data !== undefined && filtersActive ? Math.max(total.data, shown) : shown;
  return (
    <section data-testid="projects-section-page">
      <div className="projects-heading" ref={heading} tabIndex={-1}>
        <PageTitle>{home ? 'Home' : 'Projects'}</PageTitle>{/* OWN-D104: also the tab title */}
        <NewProjectButton />
      </div>
      <div id="filters" tabIndex={-1}>
        <FilterBar lifecycleValues={home ? IN_PLAN_LIFECYCLES : [...IN_PLAN_LIFECYCLES, ...CLOSED_LIFECYCLES]} result={{ shown, total: count, noun: 'projects' }} />
      </div>
      {toolbar}
      {selecting && selection.chosen.length > 0 ? <BulkBar count={selection.chosen.length} onEdit={(opener) => openFrom(opener, { kind: 'bulk' })} onShift={(opener) => openFrom(opener, { kind: 'shift' })} onClear={selection.clear} /> : null}
      {cut && !pending && !failed ? <p className="muted projects-cut-note" data-testid="projects-cut-note">{cut}</p> : null}
      {body}
      {dialog?.kind === 'status' ? <StatusChangeDialog projectKey={dialog.key} title={dialog.title} to={dialog.to} onClose={closeDialog} /> : null}
      {dialog?.kind === 'closure' ? <ClosureDialog projectKey={dialog.key} onClose={closeDialog} /> : null}
      {dialog?.kind === 'delete' ? <DeleteProjectDialog projectKey={dialog.key} onClose={closeDialog} /> : null}
      {dialog?.kind === 'bulk' ? <BulkDialog rows={selection.chosen} context={context} onClose={closeDialog} onSaved={selection.clear} /> : null}
      {dialog?.kind === 'shift' ? <ShiftDialog projects={selection.chosen} onClose={closeDialog} onSaved={selection.clear} /> : null}
      {canWrite ? <UnsavedGuard view /> : null}
      {settled && !failed ? <span className="sr-only" data-testid="projects-ready" /> : null}
    </section>
  );
}
