// R1-PROJECTS: the Cards view (UI-304), the dashboard tab Projects: grouped cards with chips and an expandable body that is
// loaded when it is open and first comes near the viewport (UC-44). OWN-D112: for a reader who may write (`actions`) a card has the status menu; on
// Projects its expanded body also has Edit closure (a closed project) and Delete (the owner).
import { useRef } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { isClosedLifecycle } from '@pp/engine/internal';
import { Button, Card, Chip, ErrorState, LoadingState, Markdown, labelOf, safeLink } from '../../components/index.ts';
import { useSettings, useToday } from '../../api/queries.ts';
import { goalSeries } from '../../styles/tokens.ts';
import { formatDate, sourcedDate } from '../../dates.ts';
import { GoalChips, slug } from './Table.tsx';
import type { GoalInfo } from './Table.tsx';
import { RowStatus } from './cells.tsx';
import type { RowActions } from './cells.tsx';
import { useProjectPeek } from './queries.ts';
import { useSeen } from './useSeen.ts';
import { effort, projectRowHref } from '../project/project.ts';
import type { ExternalRef } from '../project/project.ts';
import { TaskRefs } from '../project/TaskRefs.tsx';
import { lateFirst, lateMilestoneIds } from '../late.ts';
import { datesChipText, deadlineChip, groupKeysOf, groupName, groupOrder, nextMilestoneLate, nextMilestoneText, rateOf, scopeChipText } from './projects.ts';
import type { GroupBy, GroupContext, ProjectRow, ScopeContext } from './projects.ts';

interface PeekMilestone { id: string; kind: string; number: number | null; name: string; date: string | null; plannedDate: string | null; status?: string }
interface PeekTask { id: string; name: string; effortDays: number | null; status: string; externalRefs?: ExternalRef[] }
interface PeekDependency { dependencyId: string; need: string | null; needCalculated: boolean; owner: string; status: string; milestoneNumber: number | null; landsLate: boolean }
interface PeekPerson { assignmentId: string; name: string; kind: string; allocationPercent: number | null; availability: number | null; role: string | null }
interface PeekDated { refId: string; label: string; date: string | null; type: string; calculated?: boolean }

function Section({ title, children, testId }: { title: string; children: ReactNode; testId: string }) {
  return (
    <section className="projects-peek-section" data-testid={testId}>
      <h4>{title}</h4>
      {children}
    </section>
  );
}

/** OWN-D101: the item's own text is the link (no "Open in project page"). `to` (UC-46) is the address of the item's row on the project page; without it the link opens the page. */
function ItemLink({ projectKey, to, children }: { projectKey: string; to?: string; children: ReactNode }) {
  return <Link to={to ?? `/projects/${projectKey}`}>{children}</Link>;
}

/** OWN-D104: the pill shows only its value; what it is stays in the tooltip and in hidden text for screen readers (a `title` on a plain span is not reliably read). */
function LabelledChip({ label, value, testId }: { label: string; value: string; testId: string }) {
  return <Chip testId={testId} title={`${label}: ${value}`}><span className="sr-only">{label}: </span>{value}</Chip>;
}

/** OWN-D105: the bullet of a done milestone or task is a check mark (projects.css); the hidden text says it to screen readers. */
function StatusItem({ done, children }: { done: boolean; children: ReactNode }) {
  return <li className={done ? 'projects-item-done' : undefined}>{children}{done ? <span className="sr-only"> (done)</span> : null}</li>;
}

function Peek({ row, scope, load, home, goals, actions }: { row: ProjectRow; scope: ScopeContext; load: boolean; home: boolean; goals: ReadonlyMap<string, GoalInfo>; actions: RowActions | null }) {
  const peek = useProjectPeek(row.key, load);
  const settings = useSettings();
  if (peek.isPending) return <LoadingState area={`projects-peek-${row.key}`} rows={3} label="Loading the project" />;
  if (peek.isError && peek.data === undefined) return <ErrorState area={`projects-peek-${row.key}`} error={peek.error} onRetry={() => void peek.refetch()} />;
  const { project, plan } = peek.data;
  const milestones = plan.milestones as unknown as PeekMilestone[];
  const tasks = plan.tasks as unknown as PeekTask[];
  const dependencies = plan.dependencies as unknown as PeekDependency[];
  const people = plan.people as unknown as PeekPerson[];
  const dated = plan.datedItems as unknown as PeekDated[];
  const brief = project.brief;
  const jira = settings.data?.jiraBaseUrl ?? null;
  // UC-45: a task's days read as they do on the project page (`effort`: at most two decimals, hours with the preference)
  const taskDays = (days: number | null): string => (days === null ? 'no size' : effort(days, scope));
  // UC-36, OWN-D116: a past-due milestone starts with "Late N days", so the line is cut after the warning; OWN-D105: no other status is written, a done item has a check mark for its bullet
  const lateIds = lateMilestoneIds(plan.scheduleNotes);
  const rate = rateOf(row);
  const milestoneLate = (m: PeekMilestone): string | null => lateFirst({ ...m, date: m.date ?? m.plannedDate }, lateIds, peek.data.today);
  return (
    <div className="projects-peek" data-testid={`projects-card-body-${row.key}`}>
      <p className="projects-peek-pills">
        <LabelledChip label="Lifecycle" value={labelOf('lifecycle', project.lifecycle)} testId={`projects-peek-lifecycle-${row.key}`} />{' '}
        <LabelledChip label="Health" value={labelOf('health', project.health)} testId={`projects-peek-health-${row.key}`} />
        {home ? (
          <>
            {' '}<GoalChips goalIds={row.goalIds} goals={goals} testId={`projects-chip-goals-${row.key}`} />
            {row.groupName ? <>{' '}<LabelledChip label="Group" value={row.groupName} testId={`projects-chip-group-${row.key}`} /></> : null}
            {rate !== '—' ? <>{' '}<Chip testId={`projects-chip-people-${row.key}`}>People {rate}</Chip></> : null}
          </>
        ) : null}
      </p>
      <dl className="projects-facts">
        {brief ? (
          <>
            <dt>Plan brief</dt>
            <dd className="project-brief-text" data-testid={`projects-peek-brief-${row.key}`}><Markdown source={brief} /></dd>
          </>
        ) : null}
        {project.epic ? (
          <>
            <dt>Epic</dt>
            <dd data-testid={`projects-peek-epic-${row.key}`}>
              {(() => {
                const link = jira ? safeLink(`${jira.replace(/\/$/, '')}/browse/${project.epic}`) : null;
                return link ? <a href={link.href} target="_blank" rel="noopener noreferrer nofollow">{project.epic}</a> : project.epic;
              })()}
            </dd>
          </>
        ) : null}
      </dl>
      {/* OWN-D112 (UI-343, P03-AC-28): the closure of a closed project; the note is internal, so a viewer's answer has none */}
      {isClosedLifecycle(project.lifecycle) ? (
        <Section title="Closure" testId={`projects-peek-closure-${row.key}`}>
          {project.closure ? (
            <>
              <p className="projects-closure">{labelOf('lifecycle', project.lifecycle)} on {formatDate(project.closure.date)}</p>
              {project.closure.outcome ? <Markdown source={project.closure.outcome} /> : null}
            </>
          ) : <p className="muted">No closure recorded.</p>}
          {actions ? <p><Button size="sm" aria-label={`${project.closure ? 'Edit closure' : 'Record closure'} of ${row.title}`} testId={`projects-closure-${row.key}`} onClick={(event) => actions.onClosure(row, event.currentTarget)}>{project.closure ? 'Edit closure' : 'Record closure'}</Button></p> : null}
        </Section>
      ) : null}
      <Section title="Milestones" testId={`projects-peek-milestones-${row.key}`}>
        {milestones.length === 0 ? <p className="muted">None.</p> : (
          <ul className="projects-list">
            {milestones.map((m) => <StatusItem key={m.id} done={m.status === 'done'}>{milestoneLate(m) ? <><span className="muted">{milestoneLate(m)}</span> · </> : null}<ItemLink projectKey={row.key} to={projectRowHref(row.key, m.kind === 'deadline' ? 'deadline' : 'milestone', m.id)}>{m.number !== null ? `${m.number}. ` : ''}{m.name}</ItemLink>{m.date ? `, ${formatDate(m.date)}` : m.plannedDate ? `, ${sourcedDate(m.plannedDate, true)}` : ', no date'}</StatusItem>)}
          </ul>
        )}
      </Section>
      <Section title="Tasks" testId={`projects-peek-tasks-${row.key}`}>
        {tasks.length === 0 ? <p className="muted">None.</p> : (
          <ul className="projects-list">
            {tasks.map((t) => <StatusItem key={t.id} done={t.status === 'done'}><ItemLink projectKey={row.key}>{t.name}</ItemLink> <span className="muted">({taskDays(t.effortDays)})</span>{t.externalRefs?.length ? <>{' '}<TaskRefs refs={t.externalRefs} jira={jira} testId={`projects-peek-task-${t.id}-ref`} /></> : null}</StatusItem>)}
          </ul>
        )}
      </Section>
      <Section title="People" testId={`projects-peek-people-${row.key}`}>
        {people.length === 0 ? <p className="muted">None.</p> : (
          <ul className="projects-list">
            {people.map((p) => (
              <li key={p.assignmentId}>
                <ItemLink projectKey={row.key}>{p.name}</ItemLink>{p.role ? `, ${p.role}` : ''} <span className="muted">{p.kind === 'stakeholder' ? 'Stakeholder' : `Allocation ${p.allocationPercent === null ? '—' : `${p.allocationPercent}%`}, Capacity ${p.availability === null ? 'not set' : `${p.availability}%`}`}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>
      {/* OWN-D106: Home leaves out Dependencies and Dated items; the Projects page keeps them */}
      {home ? null : (
        <>
          <Section title="Dependencies" testId={`projects-peek-dependencies-${row.key}`}>
            {dependencies.length === 0 ? <p className="muted">None.</p> : (
              <ul className="projects-list">
                {dependencies.map((d) => (
                  <li key={d.dependencyId}>
                    <ItemLink projectKey={row.key} to={projectRowHref(row.key, 'dependency', d.dependencyId)}>{d.milestoneNumber !== null ? `Milestone ${d.milestoneNumber}: ` : ''}needed by {d.need ? sourcedDate(d.need, d.needCalculated) : 'no date'}</ItemLink>, {d.owner ? `owner ${d.owner}` : 'no owner'} <span className="muted">({labelOf('dependency.status', d.status)})</span>{d.landsLate ? <> <Chip variant="warn">Lands late</Chip></> : null}
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Section title="Dated items" testId={`projects-peek-dated-${row.key}`}>
            {dated.length === 0 ? <p className="muted">None.</p> : (
              <ul className="projects-list">
                {dated.map((item) => <li key={`${item.refId}:${item.type}`}>{item.date ? `${sourcedDate(item.date, item.calculated)}: ` : ''}<ItemLink projectKey={row.key}>{item.label}</ItemLink></li>)}
              </ul>
            )}
          </Section>
        </>
      )}
      <p className="projects-peek-actions">
        <Link to={`/projects/${row.key}`} className="btn" data-testid={`projects-open-${row.key}`}>Open project page</Link>
        {actions?.onDelete ? <Button aria-label={`Delete project ${row.title}`} testId={`projects-delete-${row.key}`} onClick={(event) => actions.onDelete?.(row, event.currentTarget)}>Delete project…</Button> : null}
      </p>
    </div>
  );
}

export interface ProjectCardsProps {
  rows: ProjectRow[];
  groupBy: GroupBy;
  goals: ReadonlyMap<string, GoalInfo>;
  goalList: GroupContext['goals'];
  scope: ScopeContext;
  /** OWN-D101: Home keeps Goal, Group and the People rate off the card front; they show in the expanded body. */
  home?: boolean;
  open: ReadonlySet<string>;
  onToggleOpen: (key: string) => void;
  /** OWN-D112: null for a reader who may not write. */
  actions?: RowActions | null;
}

function CardView({ row, goals, scope, open, onToggleOpen, groupKey, by, home, actions }: { home: boolean; actions: RowActions | null; row: ProjectRow; goals: ReadonlyMap<string, GoalInfo>; scope: ScopeContext; open: boolean; onToggleOpen: (key: string) => void; groupKey: string; by: GroupBy }) {
  const first = row.goalIds[0] ? goals.get(row.goalIds[0]) : undefined;
  const series = goalSeries(first ? first.rank : null);
  const scopeChip = scopeChipText(row, scope);
  const deadline = deadlineChip(row);
  const rate = rateOf(row);
  const also = by === 'goal' ? row.goalIds.filter((id) => id !== groupKey) : [];
  const bodyId = `projects-card-body-region-${row.key}-${slug(groupKey)}`;
  const bodyRef = useRef<HTMLDivElement>(null);
  const late = nextMilestoneLate(row, useToday(home).data);
  const seen = useSeen(bodyRef, open); // UC-44: the body is read when the open card comes near the viewport
  return (
    <Card
      accent={series.colorVar}
      testId={`projects-card-${row.key}`}
      headingLevel={3}
      title={(
        <span className="projects-card-title">
          <Link to={`/projects/${row.key}`} data-testid={`projects-card-link-${row.key}`}>{row.title}</Link>
        </span>
      )}
    >
      <div className="projects-chips" data-testid={`projects-card-chips-${row.key}`}>
        {home ? null : <GoalChips goalIds={row.goalIds} goals={goals} testId={`projects-chip-goals-${row.key}`} />}
        <Chip testId={`projects-chip-dates-${row.key}`}>{datesChipText(row)}</Chip>
        {row.type === 'event' ? <Chip testId={`projects-chip-event-${row.key}`}>Event</Chip> : null}
        {row.groupName && !home ? <LabelledChip label="Group" value={row.groupName} testId={`projects-chip-group-${row.key}`} /> : null}
        {also.length > 0 ? <Chip testId={`projects-chip-also-${row.key}`}>also in {also.map((id) => goals.get(id)?.name ?? id).join(', ')}</Chip> : null}
        {scopeChip ? <Chip testId={`projects-chip-scope-${row.key}`}>{scopeChip}</Chip> : null}
        {rate !== '—' && !home ? <Chip testId={`projects-chip-people-${row.key}`}>People {rate}</Chip> : null}
        {row.who.length > 0 ? <LabelledChip label="Who" value={row.who.join(', ')} testId={`projects-chip-who-${row.key}`} /> : null}
        {deadline ? <Chip variant={deadline.kind === 'soft' ? 'info' : 'crit'} testId={`projects-chip-deadline-${row.key}`}>{deadline.text}</Chip> : null}
        {/* OWN-D112: not said twice: the menu below shows the status of a card that has one ("At risk" is not a status and stays) */}
        {row.statusLabel !== 'Active' && !(actions && row.statusLabel === labelOf('lifecycle', row.lifecycle)) ? <Chip testId={`projects-chip-status-${row.key}`}>{row.statusLabel}</Chip> : null}
      </div>
      {/* OWN-D107: Home shows the next milestone on the card front, with the text of the table's cell; a project without one has no line. OWN-D108: here a calculated date reads as a plain date */}
      {/* OWN-D168: a late one says so before its name, as in the expanded card (OWN-D116) */}
      {home && row.nextMilestone ? <p className="projects-card-next" data-testid={`projects-card-next-${row.key}`}>Next: {late ? <><span className="muted">{late}</span> · </> : null}{nextMilestoneText(row, { plain: true })}</p> : null}
      <p className="projects-card-actions">
        <Button size="sm" testId={`projects-card-toggle-${row.key}`} aria-expanded={open} aria-controls={bodyId} onClick={() => onToggleOpen(row.key)}>
          {open ? 'Collapse' : 'Expand'}
        </Button>
        {actions ? <RowStatus row={row} actions={actions} testId={`projects-status-${row.key}`}>{labelOf('lifecycle', row.lifecycle)}</RowStatus> : null}
      </p>
      <div id={bodyId} ref={bodyRef} hidden={!open}>{open ? <Peek row={row} scope={scope} load={seen} home={home} goals={goals} actions={actions} /> : null}</div>
    </Card>
  );
}

export function ProjectCards({ rows, groupBy, goals, goalList, scope, home = false, open, onToggleOpen, actions = null }: ProjectCardsProps) {
  const context: GroupContext = { goals: goalList };
  const order = groupOrder(rows, groupBy, context);
  return (
    <div className="projects-cards" data-testid="projects-cards">
      {order.map((key) => {
        const members = rows.filter((row) => groupKeysOf(row, groupBy).includes(key));
        if (members.length === 0) return null;
        const name = groupBy === 'none' ? null : groupName(key, groupBy, rows, context);
        return (
          <section key={key} className="projects-group" aria-label={name ?? 'Projects'} data-testid={name ? `projects-group-${slug(name)}` : undefined}>
            {name ? <h2 className="projects-group-heading">{name} <span className="muted">({members.length})</span></h2> : null}
            <div className="card-grid">
              {members.map((row) => <CardView key={`${key}/${row.id}`} row={row} goals={goals} scope={scope} open={open.has(row.key)} onToggleOpen={onToggleOpen} groupKey={key} by={groupBy} home={home} actions={actions} />)}
            </div>
          </section>
        );
      })}
    </div>
  );
}
