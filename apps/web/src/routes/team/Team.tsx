// OWN-D54 (2026-12-20): the Team screen at `/team` (OWN-D56: labelled Team; the `/people` screen is labelled People): every person (active and inactive)
// with their capacity today and its dated changes, in `settings.peopleOrder` then name. OWN-D132 (OWN-D124): the owner and a planner edit people and their
// capacity here; Delete is the owner's; everyone else reads. No e-mail is shown, to anyone.
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { Button, Chip, DataTable, EmptyState, ErrorState, LoadingState, PageTitle } from '../../components/index.ts';
import type { Column } from '../../components/index.ts';
import { UnsavedGuard, useOpenerFocus } from '../../components/entry/index.ts';
import { useSession } from '../../api/queries.ts';
import { canPlan, isOwner } from '../settings/settings.ts';
import { CapacityDialog } from './CapacityDialog.tsx';
import { PersonDialogs } from './PersonDialogs.tsx';
import type { PersonDialogState } from './PersonDialogs.tsx';
import { useTeam } from './queries.ts';
import { capacityChanges, capacityTodayText, companyText, kindText, personHref, statusText } from './team.ts';
import type { TeamPerson } from './team.ts';
import './team.css';

const columns: Column<TeamPerson>[] = [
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

type Open = PersonDialogState | { kind: 'capacity'; person: TeamPerson };

export function TeamPage() {
  const team = useTeam();
  const session = useSession();
  const [open, setOpen] = useState<Open | null>(null);
  const add = useRef<HTMLButtonElement>(null);
  const remember = useOpenerFocus(open !== null, add);
  const writer = canPlan(session.data);
  const owner = isOwner(session.data);
  const people = team.data ?? [];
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
  else body = <DataTable columns={shown} rows={people} rowKey={(p) => p.id} caption="People and their capacity" testId="team-table" rowTestId={(p) => `team-person-${p.id}`} regionLabel="People table" />;
  return (
    <section data-testid="team-page">
      <PageTitle>Team</PageTitle>
      {writer && team.data ? <p><Button ref={add} variant="primary" testId="team-button-add" onClick={(event) => show(event.currentTarget, { kind: 'add' })}>Add person</Button></p> : null}
      {writer && people.some((p) => p.kind === 'stakeholder') ? <p className="muted" data-testid="team-stakeholder-line">A stakeholder does no project work, so there is no capacity to set for them.</p> : null}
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
