// P8: the Dependencies screen at `/dependencies` (UI-520..526, UI 4.7), the dashboard tab Dependencies. Data comes
// from `plan.dependencyTracker` through the generated client; the URL holds the filters (UI-110): Goal and Person from the
// shared bar, Type here (the bar does not carry it), and `show` for the tile view. The engine decides every state, date and
// note (BR-DEPTRACK); this page only shows them. R2-DEPS (OWN-D127): for the owner and a planner each line has Edit (needed by, owner)
// and Resolve (also the key `v`), in `LineDialogs.tsx`; everyone else reads. Not built here: the explain popover on a needed-by date
// (withdrawn with R3-EXPLAIN, OWN-D138), copy as Markdown (R4-COPYAS).
import { Fragment, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Button, Card, Chip, EmptyState, ErrorState, FilterBar, FilteredEmptyState, LABELS, LoadingState, PageTitle, Popover, labelOf, parseFilters } from '../../components/index.ts';
import { UnsavedGuard, useOpenerFocus } from '../../components/entry/index.ts';
import { isShortcut } from '../../components/shortcuts.ts';
import { useGoalOptions, usePeopleOptions, useSession, useSettings, useToday } from '../../api/queries.ts';
import { serverText, sourcedDate } from '../../dates.ts';
import { useTracker } from './queries.ts';
import { projectRowHref } from '../project/project.ts';
import { canWriteWaits } from '../project/waitForm.ts';
import { LineDialogs } from './LineDialogs.tsx';
import type { LineDialogState } from './LineDialogs.tsx';
import { TILE_ORDER, bySection, groupsForShow, lineSlug, milestoneText, needFromText, nextShow, noteTexts, ownersOnly, parseOwnerOnly, parseShow, parseTypes, sectionHint, sectionTitle, tileLabel, toggleType } from './tracker.ts';
import type { SectionState, TileKey, TrackerData, TrackerGroup, TrackerRow } from './tracker.ts';
import { lineName } from './writes.ts';
import './dependencies.css';

const TYPES = Object.keys(LABELS['dependency.type']);

/** Every write starts from the live URL (R1P6A-D8): react-router's updater is handed the params of the render that made it. */
function useLiveParams() {
  const [params, setParams] = useSearchParams();
  const write = (change: (next: URLSearchParams) => void, replace = false) => {
    const next = new URLSearchParams(window.location.search);
    change(next);
    setParams(next, { replace });
  };
  return { params, write };
}

function RowDetail({ row }: { row: TrackerRow }) {
  return (
    <li className="deps-row" data-testid={`deps-row-${row.dependencyId}`}>
      <div className="deps-row-head">
        <Link to={projectRowHref(row.projectKey, 'dependency', row.dependencyId)} className="deps-row-project">{row.projectTitle}</Link>
        <span className="muted">{milestoneText(row)}</span>
        {row.landsLate ? <Chip variant="warn" testId={`deps-chip-lands-late-${row.dependencyId}`}>Lands late</Chip> : null}
        {row.status === 'conflict' ? <Chip variant="crit">Conflict to resolve</Chip> : null}
      </div>
      <dl className="deps-row-facts">
        <div><dt>Needed by</dt><dd>{row.need ? `${sourcedDate(row.need, row.needCalculated)}${row.needFrom ? ` (${row.needFrom === 'milestone' ? 'milestone date' : row.needFrom === 'window' ? 'window start' : 'needed-by date'})` : ''}` : 'No date'}</dd></div>
        <div><dt>Owner</dt><dd>{row.owner ? `${row.owner}${row.ownerFrom ? ` (${row.ownerFrom})` : ''}` : 'No owner'}</dd></div>
        {row.notes.length > 0 || row.close ? <div><dt>Notes</dt><dd>{[...row.notes, row.close].filter((text) => text !== '').map(serverText).join('; ')}</dd></div> : null}
      </dl>
    </li>
  );
}

interface LineProps {
  group: TrackerGroup;
  expanded: boolean;
  tabbable: boolean;
  onToggle: () => void;
  onFocusLine: () => void;
  /** R2-DEPS: opens a dialog for the line; null for a reader who may not write. */
  onAct: Act | null;
}
type Act = (kind: LineDialogState['kind'], group: TrackerGroup, trigger: HTMLElement) => void;

function Line({ group, expanded, tabbable, onToggle, onFocusLine, onAct }: LineProps) {
  const slug = lineSlug(group.key);
  const detailId = `deps-detail-${useId()}`;
  const name = lineName(group);
  const needFrom = needFromText(group);
  const notes = noteTexts(group);
  const shared = group.rows.length > 1;
  return (
    <>
      <tr data-testid={`deps-line-${slug}`} data-line-key={group.key} data-state={group.state}>
        <td className="deps-need" data-testid={`deps-need-${slug}`}>
          {group.need ? <strong>{sourcedDate(group.need, group.needCalculated)}</strong> : <Chip variant="crit">No date</Chip>}
          {needFrom ? <div className="muted deps-from" data-testid={`deps-need-from-${slug}`}>{needFrom}</div> : null}
        </td>
        <td>
          <button
            type="button"
            className="deps-toggle"
            data-line-button={group.key}
            data-testid={`deps-toggle-${slug}`}
            tabIndex={tabbable ? 0 : -1}
            aria-expanded={expanded}
            aria-controls={expanded ? detailId : undefined}
            onClick={onToggle}
            onFocus={onFocusLine}
          >
            <span aria-hidden="true" className="deps-caret">{expanded ? '▾' : '▸'}</span>
            <span>{name}</span>
          </button>
          {shared ? <Chip testId={`deps-chip-projects-${slug}`}>{group.rows.length} projects</Chip> : null}
        </td>
        <td>{labelOf('dependency.type', group.type)}</td>
        <td data-testid={`deps-owner-${slug}`}>
          {group.owners.length > 0 ? (
            <>
              <div>{group.owners.join(', ')}</div>
              {group.ownerFrom ? <div className="muted deps-from">{group.ownerFrom}</div> : null}
            </>
          ) : <Chip variant="crit">No owner</Chip>}
        </td>
        <td>
          <ul className="deps-waiting" data-testid={`deps-waiting-${slug}`}>
            {group.rows.map((row) => (
              <li key={row.dependencyId}>
                <Link to={projectRowHref(row.projectKey, 'dependency', row.dependencyId)}>{row.projectTitle}</Link>
                <span className="muted"> · {milestoneText(row)}{shared && row.need ? ` · ${sourcedDate(row.need, row.needCalculated)}` : ''}</span>
                {row.landsLate ? <> <Chip variant="warn">Lands late</Chip></> : null}
              </li>
            ))}
          </ul>
        </td>
        <td data-testid={`deps-notes-${slug}`}>
          {notes.length > 0 ? <ul className="deps-notes">{notes.map((text) => <li key={text}>{text}</li>)}</ul> : null}
        </td>
        {onAct ? (
          <td>
            <span className="deps-actions">
              <Button size="sm" aria-label={`Edit dependency ${name}`} testId={`deps-edit-${slug}`} onClick={(event) => onAct('edit', group, event.currentTarget)}>Edit</Button>
              <Button size="sm" aria-label={`Resolve dependency ${name}`} aria-keyshortcuts="v" title="Resolve (v)" testId={`deps-resolve-${slug}`} onClick={(event) => onAct('resolve', group, event.currentTarget)}>Resolve</Button>
            </span>
          </td>
        ) : null}
      </tr>
      {expanded ? (
        <tr id={detailId} className="deps-detail" data-line-key={group.key} data-testid={`deps-detail-${slug}`}>
          <td colSpan={onAct ? 7 : 6}>
            <ul className="deps-rows" aria-label={`${name}: one row per project`}>
              {group.rows.map((row) => <RowDetail key={row.dependencyId} row={row} />)}
            </ul>
          </td>
        </tr>
      ) : null}
    </>
  );
}

interface SectionProps {
  state: SectionState;
  groups: TrackerGroup[];
  soonDays: number | null;
  soonUntil: string | null;
  open: boolean;
  onToggleSection: () => void;
  expandedLines: ReadonlySet<string>;
  activeKey: string | null;
  onToggleLine: (key: string) => void;
  onFocusLine: (key: string) => void;
  onAct: Act | null;
}

function Section({ state, groups, soonDays, soonUntil, open, onToggleSection, expandedLines, activeKey, onToggleLine, onFocusLine, onAct }: SectionProps) {
  const bodyId = `deps-body-${useId()}`;
  const title = sectionTitle(state, soonDays);
  return (
    <Card
      testId={`deps-section-${state}`}
      title={
        <button type="button" className="deps-section-toggle" aria-expanded={open} aria-controls={bodyId} data-testid={`deps-section-toggle-${state}`} onClick={onToggleSection}>
          <span aria-hidden="true" className="deps-caret">{open ? '▾' : '▸'}</span>
          <span>{title} · <span data-testid={`deps-section-count-${state}`}>{groups.length}</span></span>
        </button>
      }
    >
      <p className="muted deps-hint" data-testid={`deps-hint-${state}`}>{sectionHint(state, soonUntil)}</p>
      <div id={bodyId} hidden={!open}>
        {open ? (
          <div className="table-wrap deps-table-wrap" role="region" aria-label={`${title} dependencies`} tabIndex={0}>
            <table className="table deps-table">
              <caption className="sr-only">{title}</caption>
              <thead>
                <tr><th scope="col">Needed by</th><th scope="col">Dependency</th><th scope="col">Type</th><th scope="col">Owner</th><th scope="col">Waiting on it</th><th scope="col">Notes</th>{onAct ? <th scope="col">Actions</th> : null}</tr>
              </thead>
              <tbody>
                {groups.map((group) => (
                  <Fragment key={group.key}>
                    <Line group={group} expanded={expandedLines.has(group.key)} tabbable={activeKey === group.key} onToggle={() => onToggleLine(group.key)} onFocusLine={() => onFocusLine(group.key)} onAct={onAct} />
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </Card>
  );
}

function typeChips(types: string[], remove: (type: string) => void) {
  return types.map((type) => (
    <Chip key={type} testId={`deps-chip-type-${type}`} removeLabel={`Type: ${labelOf('dependency.type', type)}`} onRemove={() => remove(type)}>Type: {labelOf('dependency.type', type)}</Chip>
  ));
}

export function DependenciesPage() {
  const { params, write } = useLiveParams();
  const filters = parseFilters(params);
  const types = parseTypes(params, TYPES);
  const show = parseShow(params.get('show'));
  // OWN-D168: "Owner only" is worked out from every line: the server's `person` leaves out the projects that wait on the person's own project
  const ownerOnly = parseOwnerOnly(params) && filters.person.length > 0;
  const trackerFilters = { goal: filters.goal, person: ownerOnly ? [] : filters.person, type: types };
  const filtersActive = filters.goal.length + filters.person.length + types.length > 0;

  const tracker = useTracker(trackerFilters);
  const settings = useSettings();
  const goalsQuery = useGoalOptions();
  const people = usePeopleOptions();
  const soonDays = settings.data?.dependencySoonDays ?? null;

  const [collapsed, setCollapsed] = useState<ReadonlySet<SectionState>>(new Set());
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const filtersRef = useRef<HTMLDivElement>(null);

  // R2-DEPS: the same rule as the project page's dependency controls; the server refuses a caller who may not write
  const session = useSession();
  const canWrite = canWriteWaits(session.data);
  const today = useToday();
  const dates = { today: today.data ?? '', fiscalYearStartMonth: settings.data?.fiscalYearStartMonth ?? 1 };
  const [dialog, setDialog] = useState<LineDialogState | null>(null);

  const chosen = filters.person.join(',');
  const data: TrackerData | undefined = useMemo(() => {
    if (!tracker.data || !ownerOnly) return tracker.data;
    const ids = chosen.split(',');
    return ownersOnly(tracker.data, new Set((people.data ?? []).filter((person) => ids.includes(person.id)).map((person) => person.name)), ids.includes('none'));
  }, [tracker.data, ownerOnly, chosen, people.data]);
  const shown = useMemo(() => (data ? groupsForShow(data.groups, show) : []), [data, show]);
  const sections = useMemo(() => bySection(shown), [shown]);
  const visibleKeys = [...sections.entries()].filter(([state]) => !collapsed.has(state)).flatMap(([, list]) => list.map((g) => g.key));
  const tabbableKey = activeKey !== null && visibleKeys.includes(activeKey) ? activeKey : (visibleKeys[0] ?? null);

  // After a dialog the keyboard goes back to the control that opened it. A resolved line is gone and a dated one is in another section: then to the
  // line itself, else to the line that took its place, else to the filters.
  const acted = useRef<{ key: string; index: number } | null>(null);
  const fallback = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (acted.current === null) return;
    const { key, index } = acted.current;
    const next = visibleKeys.includes(key) ? key : visibleKeys[Math.min(index, visibleKeys.length - 1)];
    fallback.current = (next === undefined ? null : lineButton(next)) ?? filtersRef.current;
  });
  const remember = useOpenerFocus(dialog !== null, fallback);
  const act: Act = (kind, group, trigger) => {
    acted.current = { key: group.key, index: Math.max(0, visibleKeys.indexOf(group.key)) };
    remember(trigger);
    setDialog({ kind, group });
  };

  // UC-42: a toggle starts from the live URL, not from this render's `types` or `show`: two quick clicks are two changes (`write` hands over the live parameters)
  const flipType = (type: string) => write((copy) => {
    const next = toggleType(parseTypes(copy, TYPES), type);
    copy.delete('type');
    if (next.length > 0) copy.set('type', next.join(','));
  });
  const pressTile = (tile: TileKey) => write((copy) => {
    const next = nextShow(parseShow(copy.get('show')), tile);
    copy.delete('show');
    if (next) copy.set('show', next);
  });
  const clearAll = () => write((copy) => {
    for (const key of ['goal', 'person', 'group', 'lifecycle', 'q', 'type', 'show', 'role']) copy.delete(key);
  });

  const toggleLine = (key: string) => setExpanded((current) => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });
  const toggleSection = (state: SectionState) => setCollapsed((current) => {
    const next = new Set(current);
    if (next.has(state)) next.delete(state);
    else next.add(state);
    return next;
  });

  function lineButton(key: string): HTMLButtonElement | null {
    const buttons = rootRef.current?.querySelectorAll<HTMLButtonElement>('button[data-line-button]') ?? [];
    return [...buttons].find((button) => button.dataset.lineButton === key) ?? null;
  }
  const focusButton = (key: string) => lineButton(key)?.focus();

  // UI-525 keyboard: arrows (and Home/End) move across the lines with one tab stop; Enter and Space toggle the focused line;
  // Esc closes an expanded line and returns focus to it (S08-4). R2-DEPS: `v` anywhere in a line opens its Resolve dialog, not while a field has the keyboard.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const lineHost = target.closest<HTMLElement>('[data-line-key]');
    if (isShortcut('dependencies.collapse', event) && lineHost) {
      const key = lineHost.dataset.lineKey ?? '';
      if (expanded.has(key)) {
        event.preventDefault();
        event.stopPropagation();
        setExpanded((current) => {
          const next = new Set(current);
          next.delete(key);
          return next;
        });
        setActiveKey(key);
        // Restore focus only if the collapse dropped it: when focus was already on a line button, or the user has moved it on before this frame, it is left alone (QA-STAB-D6).
        requestAnimationFrame(() => {
          const active = document.activeElement;
          if (active === null || active === document.body || !rootRef.current?.contains(active)) focusButton(key);
        });
      }
      return;
    }
    if (isShortcut('dependencies.resolve', event) && lineHost && !event.repeat && !target.closest('input, textarea, select, [contenteditable]')) {
      const group = canWrite ? data?.groups.find((one) => one.key === lineHost.dataset.lineKey) : undefined;
      if (!group) return;
      event.preventDefault(); // or the letter is typed into the date field that takes the focus
      act('resolve', group, target);
      return;
    }
    const key = target.dataset.lineButton;
    if (key === undefined || visibleKeys.length === 0 || !(isShortcut('dependencies.move', event) || isShortcut('dependencies.ends', event))) return;
    const index = visibleKeys.indexOf(key);
    let nextIndex: number;
    if (event.key === 'ArrowDown') nextIndex = Math.min(visibleKeys.length - 1, index + 1);
    else if (event.key === 'ArrowUp') nextIndex = Math.max(0, index - 1);
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = visibleKeys.length - 1;
    else return;
    event.preventDefault();
    const nextKey = visibleKeys[nextIndex];
    if (nextKey !== undefined) {
      setActiveKey(nextKey);
      focusButton(nextKey);
    }
  };

  const names = new Map<string, string>([...(goalsQuery.data ?? []).map((g): [string, string] => [g.id, g.name]), ...(people.data ?? []).map((p): [string, string] => [p.id, p.name])]);
  const emptyChips = [
    ...filters.goal.map((id) => ({ key: `goal-${id}`, label: `Goal: ${id === 'none' ? 'No goal' : (names.get(id) ?? id)}` })),
    ...filters.person.map((id) => ({ key: `person-${id}`, label: `${ownerOnly ? 'Owner' : 'Person'}: ${names.get(id) ?? id}` })),
    ...types.map((type) => ({ key: `type-${type}`, label: `Type: ${labelOf('dependency.type', type)}` })),
    ...(show ? [{ key: 'show', label: `Showing: ${tileLabel(show, soonDays)}` }] : []),
  ];

  let body;
  if (tracker.isPending || (ownerOnly && people.isPending)) body = <LoadingState area="deps" label="Loading the dependencies" />;
  else if (ownerOnly && people.isError && !people.data) body = <ErrorState area="deps" error={people.error} onRetry={() => void people.refetch()} />; // without the names no line can be told to be theirs
  else if (tracker.isError && !data) body = <ErrorState area="deps" error={tracker.error} onRetry={() => void tracker.refetch()} />;
  else if (data) {
    const noneRecorded = data.groups.length === 0 && !filtersActive;
    if (noneRecorded) {
      body = <EmptyState area="deps" title="No dependencies recorded" />;
    } else {
      const counts = data.counts;
      const value = (tile: TileKey): number => (tile === 'open' ? counts.open : tile === 'soon' ? counts.soon : counts[tile]);
      body = (
        <>
          <div className="kpis deps-kpis" role="group" aria-label="Dependency totals">
            {TILE_ORDER.map((tile) => {
              const pressed = tile === 'open' ? show === null : show === tile;
              return (
                <button
                  key={tile}
                  type="button"
                  className="kpi deps-kpi"
                  aria-pressed={pressed}
                  data-testid={`deps-kpi-${tile}`}
                  onClick={() => pressTile(tile)}
                >
                  <span className="kpi-value" data-testid={`deps-kpi-value-${tile}`}>{value(tile)}</span>
                  <span className="kpi-label">{tileLabel(tile, soonDays)}</span>
                </button>
              );
            })}
          </div>
          {shown.length === 0 ? (
            <FilteredEmptyState area="deps" title="No dependencies match the filters." chips={emptyChips} onClear={clearAll} />
          ) : (
            <div onKeyDown={onKeyDown} ref={rootRef} className="deps-sections" data-testid="deps-sections" data-shortcuts="dependencies">
              {[...sections.entries()].map(([state, list]) => (
                <Section
                  key={state}
                  state={state}
                  groups={list}
                  soonDays={soonDays}
                  soonUntil={data.soonUntil}
                  open={!collapsed.has(state)}
                  onToggleSection={() => toggleSection(state)}
                  expandedLines={expanded}
                  activeKey={tabbableKey}
                  onToggleLine={toggleLine}
                  onFocusLine={setActiveKey}
                  onAct={canWrite ? act : null}
                />
              ))}
            </div>
          )}
          {!tracker.isFetching && !tracker.isPlaceholderData ? <span className="sr-only" data-testid="deps-ready" /> : null}
        </>
      );
    }
  }

  return (
    <section data-testid="deps-section-page">
      <PageTitle>Dependencies</PageTitle>
      <div id="filters" ref={filtersRef} tabIndex={-1}>
        <FilterBar kinds={['goal', 'person']} result={data ? { shown: shown.length, total: data.groups.length, noun: data.groups.length === 1 ? 'dependency' : 'dependencies' } : undefined} />
        <div className="deps-type" data-testid="deps-type-filter">
          {filters.person.length > 0 ? (
            <div className="field">
              <label htmlFor="deps-role">Person is</label>
              <select id="deps-role" data-testid="deps-select-role" value={ownerOnly ? 'owner' : 'any'} onChange={(event) => write((copy) => { if (event.target.value === 'owner') copy.set('role', 'owner'); else copy.delete('role'); })}>
                <option value="any">Owner or on the project</option>
                <option value="owner">Owner only</option>
              </select>
            </div>
          ) : null}
          <Popover trigger={types.length > 0 ? `Type (${types.length})` : 'Type'} triggerLabel="Type filter" triggerTestId="deps-filter-button-type" testId="deps-filter-menu-type" panelLabel="Type filter">
            <fieldset className="menu-group">
              <legend>Type</legend>
              {TYPES.map((type) => (
                <label key={type} className="menu-row">
                  <input
                    type="checkbox"
                    data-testid={`deps-filter-option-type-${type}`}
                    checked={types.includes(type)}
                    onChange={() => flipType(type)}
                  />
                  <span>{labelOf('dependency.type', type)}</span>
                </label>
              ))}
            </fieldset>
          </Popover>
          {typeChips(types, (type) => { if (parseTypes(new URLSearchParams(window.location.search), TYPES).includes(type)) flipType(type); })}
        </div>
      </div>
      {tracker.isError && data ? <ErrorState area="deps" error={tracker.error} onRetry={() => void tracker.refetch()} /> : null}
      {body}
      {canWrite ? <LineDialogs state={dialog} rows={data?.groups.flatMap((group) => group.rows) ?? []} dates={dates} onClose={() => setDialog(null)} /> : null}
      {canWrite ? <UnsavedGuard /> : null}
    </section>
  );
}
