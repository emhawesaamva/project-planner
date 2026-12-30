// OWN-D54 (2026-12-20): the Team screen at `/team` (OWN-D56: labelled Team; the load of everyone is the Workload page, `/workload`): every person (active and inactive)
// with their capacity today and its dated changes, in `settings.peopleOrder` then name. OWN-D132 (OWN-D124): the owner and a planner edit people and their
// capacity here; Delete is the owner's; everyone else reads. No e-mail is shown, to anyone. Owner 2026-12-30: every column but the actions sorts, and the people can
// be filtered by kind, company, status and text; both are in the URL (`teamFilter.ts`).
import { useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Button, Chip, DataTable, EmptyState, ErrorState, FilterFields, FilteredEmptyState, LoadingState, PageTitle } from '../../components/index.ts';
import type { Column, FilterMenu } from '../../components/index.ts';
import { UnsavedGuard, useOpenerFocus } from '../../components/entry/index.ts';
import { useSession } from '../../api/queries.ts';
import { parseSort, sortParam } from '../projects/projects.ts';
import { canPlan, isOwner } from '../settings/settings.ts';
import { CapacityDialog } from './CapacityDialog.tsx';
import { KIND_OPTIONS, STATUS_OPTIONS } from './personForm.ts';
import { PersonDialogs } from './PersonDialogs.tsx';
import type { PersonDialogState } from './PersonDialogs.tsx';
import { useTeam } from './queries.ts';
import { capacityChanges, capacityTodayText, companyText, kindText, personHref, statusText } from './team.ts';
import type { TeamPerson } from './team.ts';
import { SORT_VALUES, clearTeam, companyOptions, filterTeam, flipTeam, parseTeam } from './teamFilter.ts';
import type { TeamFilterKey } from './teamFilter.ts';
import './team.css';

const COLUMNS: Column<TeamPerson>[] = [
  { key: 'name', header: 'Name', render: (p) => <span data-testid={`team-person-${p.id}-name`}><Link to={personHref(p.id)}>{p.name}</Link></span>, title: (p) => p.name },
  { key: 'company', header: 'Company', render: (p) => <span data-testid={`team-person-${p.id}-company`}>{companyText(p)}</span> }, // OWN-D59
  { key: 'kind', header: 'Kind', render: (p) => <span data-testid={`team-person-${p.id}-kind`}>{kindText(p)}</span> },
  { key: 'status', header: 'Status', render: (p) => <span data-testid={`team-person-${p.id}-status`}><Chip variant={p.active === false ? 'warn' : undefined}>{statusText(p)}</Chip></span> },
  { key: 'capacity', header: 'Capacity today', render: (p) => <span data-testid={`team-person-${p.id}-capacity`}>{capacityTodayText(p)}</span> },
  {
    key: 'changes',
    header: 'Capacity changes',
    render: (p) => {
      const lines = capacityChanges(p.capacity);
      return lines.length === 0
        ? <span className="muted" data-testid={`team-person-${p.id}-changes`}>None</span>
        : <ul className="team-changes" data-testid={`team-person-${p.id}-changes`}>{lines.map((line) => <li key={line}>{line}</li>)}</ul>;
    },
  },
];
const columns = COLUMNS.map((column): Column<TeamPerson> => ({ ...column, sortValue: SORT_VALUES[column.key] }));

type Open = PersonDialogState | { kind: 'capacity'; person: TeamPerson };

export function TeamPage() {
  const team = useTeam();
  const session = useSession();
  const [open, setOpen] = useState<Open | null>(null);
  const add = useRef<HTMLButtonElement>(null);
  const remember = useOpenerFocus(open !== null, add);
  const writer = canPlan(session.data);
  const owner = isOwner(session.data);
  const people = useMemo(() => team.data ?? [], [team.data]);
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => parseTeam(params), [params]);
  const matching = useMemo(() => filterTeam(people, filters), [people, filters]);
  // every write starts from the live URL, as on the other screens
  const write = (change: (next: URLSearchParams) => void, replace = false) => {
    const next = new URLSearchParams(window.location.search);
    change(next);
    setParams(next, { replace });
  };
  const menu = (key: TeamFilterKey, title: string, options: FilterMenu['options']): FilterMenu => ({ key, title, options, selected: filters[key], count: filters[key].length, onToggle: (option) => write((next) => flipTeam(next, key, option.value)) });
  const menus = [menu('kind', 'Kind', KIND_OPTIONS), menu('company', 'Company', companyOptions(people, filters.company)), menu('status', 'Status', STATUS_OPTIONS)];
  const chips = [
    ...menus.flatMap(({ key, title, options, selected, onToggle }) => options.filter((option) => selected.includes(option.value)).map((option) => ({ key: `${key}-${option.value}`, text: `${title}: ${option.label}`, onRemove: () => onToggle(option) }))),
    ...(filters.q === '' ? [] : [{ key: 'q', text: `Text: ${filters.q}`, onRemove: () => write((next) => next.delete('q')) }]),
  ];
  const clear = () => write(clearTeam);
  const show = (trigger: HTMLElement, next: Open) => { remember(trigger); setOpen(next); };
  const close = () => setOpen(null);
  const shown: Column<TeamPerson>[] = writer ? [...columns, {
    key: 'actions',
    header: 'Actions',
    render: (p) => (
      <span className="team-actions">
        {p.kind === 'stakeholder' ? null : <Button size="sm" aria-label={`Capacity… of ${p.name}`} testId={`team-person-${p.id}-setcapacity`} onClick={(event) => show(event.currentTarget, { kind: 'capacity', person: p })}>Capacity…</Button>}
        <Button size="sm" aria-label={`Edit… ${p.name}`} testId={`team-person-${p.id}-edit`} onClick={(event) => show(event.currentTarget, { kind: 'edit', person: p })}>Edit…</Button>
        {owner ? <Button size="sm" aria-label={`Delete… ${p.name}`} testId={`team-person-${p.id}-delete`} onClick={(event) => show(event.currentTarget, { kind: 'delete', person: p })}>Delete…</Button> : null}
      </span>
    ),
  }] : columns;
  let body;
  if (team.isPending) body = <LoadingState area="team" label="Loading the people" />;
  else if (team.isError && !team.data) body = <ErrorState area="team" error={team.error} onRetry={() => void team.refetch()} />;
  else if (people.length === 0) body = <EmptyState area="team" title="No people yet" />;
  else if (matching.length === 0) body = <FilteredEmptyState area="team" title="No one matches" chips={chips.map(({ key, text }) => ({ key, label: text }))} onClear={clear} />;
  else body = <DataTable columns={shown} rows={matching} sort={parseSort(params.get('sort'), Object.keys(SORT_VALUES))} onSortChange={(sort) => write((next) => { const value = sortParam(sort); if (value === null) next.delete('sort'); else next.set('sort', value); }, true)} rowKey={(p) => p.id} caption="People and their capacity" testId="team-table" rowTestId={(p) => `team-person-${p.id}`} regionLabel="People table" />;
  return (
    <section data-testid="team-page">
      <PageTitle>Team</PageTitle>
      {writer && team.data ? <p><Button ref={add} variant="primary" testId="team-button-add" onClick={(event) => show(event.currentTarget, { kind: 'add' })}>Add person</Button></p> : null}
      {writer && people.some((p) => p.kind === 'stakeholder') ? <p className="muted" data-testid="team-stakeholder-line">A stakeholder does no project work, so there is no capacity to set for them.</p> : null}
      {people.length > 0 ? (
        <div id="filters" tabIndex={-1}>
          <FilterFields menus={menus} textLabel="Name or company" chips={chips} onClear={clear} result={{ shown: matching.length, total: people.length, noun: people.length === 1 ? 'person' : 'people' }} />
        </div>
      ) : null}
      {body}
      {writer ? (
        <>
          <UnsavedGuard />
          <PersonDialogs state={open === null || open.kind === 'capacity' ? null : open} people={people} onClose={close} />
          <CapacityDialog person={open?.kind === 'capacity' ? open.person : null} onClose={close} />
        </>
      ) : null}
    </section>
  );
}
