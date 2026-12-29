// R1-PROJECTS: the Projects table (UI-300, UI-301, UI-305): every cell is text or a link. The columns, the two
// presets and the group-by orders are in `projects.ts`; the shared `DataTable` draws the table. OWN-D112: for a reader who may write (`actions`) the
// cells of entered values are edited in place and the status is a menu; on Projects, outside the Legacy preset, a Select and an Actions column are added.
import { useMemo } from 'react';
import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { Button, Chip, DataTable, labelOf } from '../../components/index.ts';
import type { Column, SortState } from '../../components/index.ts';
import { EditGroup, SaveTurns, selectableLink } from '../../components/entry/index.ts';
import { useToday } from '../../api/queries.ts';
import { formatDate } from '../../dates.ts';
import { EditCell, RowStatus, editableField, fromTasks } from './cells.tsx';
import type { RowActions, Selection } from './cells.tsx';
import { goalSeries } from '../../styles/tokens.ts';
import { COLUMN_LABEL, NO_GROUP, deadlineText, endText, groupKeysOf, groupName, groupOrder, nextMilestoneCell, peopleText, rateOf, remainingText, scopeText, sortValueOf, startText, workText } from './projects.ts';
import type { ColumnKey, GroupBy, GroupContext, ProjectRow, ScopeContext } from './projects.ts';

export interface GoalInfo { id: string; name: string; rank: number }

export const slug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function GoalChips({ goalIds, goals, testId }: { goalIds: readonly string[]; goals: ReadonlyMap<string, GoalInfo>; testId: string }) {
  if (goalIds.length === 0) return <span className="muted">—</span>;
  return (
    <span className="projects-chips" data-testid={testId}>
      {goalIds.map((id) => {
        const goal = goals.get(id);
        const series = goalSeries(goal ? goal.rank : null);
        return <Chip key={id} variant="goal" dotColor={series.colorVar}>{goal?.name ?? id}</Chip>;
      })}
    </span>
  );
}

interface Context { goals: ReadonlyMap<string, GoalInfo>; scope: ScopeContext; actions: RowActions | null; today: string | undefined }

function cell(key: ColumnKey, row: ProjectRow, context: Context, groupKey: string | undefined, by: GroupBy) {
  const id = (text: string) => `projects-cell-${row.key}-${text}`;
  const { actions } = context;
  const field = actions ? editableField(key, row) : null;
  // the value is the button that opens its editor; for a reader who may not write it is the text it always was
  const edit = (shown: ReactNode): ReactNode => (actions && field ? <EditCell column={key} field={field} row={row} context={actions.context} groupKey={groupKey}>{shown}</EditCell> : shown);
  // the legacy label prints a proposed project as Active (DM-026): beside a menu that says Proposed it would be wrong, and Activate would seem to do nothing
  const status = (shown: string): ReactNode => (actions ? <RowStatus row={row} actions={actions} testId={`projects-status-${row.key}${key === 'status' ? '' : `-${key}`}`} inCell>{shown}</RowStatus> : shown);
  switch (key) {
    case 'title': {
      const others = by === 'goal' && groupKey && groupKey !== NO_GROUP ? row.goalIds.filter((goal) => goal !== groupKey) : [];
      return (
        <span className={actions ? 'projects-title-cell' : undefined} data-testid={id('title')}>
          <Link to={`/projects/${row.key}`} {...selectableLink}>{row.title}</Link>
          {row.planTitle && row.planTitle !== row.title ? <span className="muted"> ({row.planTitle})</span> : null}
          {row.type === 'event' ? <> <Chip>Event</Chip></> : null}
          {others.length > 0 ? <> <Chip testId={id('also')}>also in {others.map((goal) => context.goals.get(goal)?.name ?? goal).join(', ')}</Chip></> : null}
          {actions ? edit(null) : null}
        </span>
      );
    }
    case 'key': return <span data-testid={id('key')}>{row.key}</span>;
    case 'group': return <span data-testid={id('group')}>{edit(row.groupName ?? '—')}</span>;
    case 'goals': return <>{edit(<GoalChips goalIds={row.goalIds} goals={context.goals} testId={id('goals')} />)}</>;
    case 'status': return <span data-testid={id('status')}>{status(actions && row.lifecycle === 'proposed' ? labelOf('lifecycle', row.lifecycle) : row.statusLabel)}</span>;
    case 'lifecycle': return <span data-testid={id('lifecycle')}>{status(labelOf('lifecycle', row.lifecycle))}</span>;
    case 'health': return <span data-testid={id('health')}>{edit(labelOf('health', row.health))}</span>;
    case 'type': return <span data-testid={id('type')}>{labelOf('project.type', row.type)}</span>;
    case 'start': return <span data-testid={id('start')}>{edit(startText(row))}</span>;
    case 'end': {
      const end = endText(row);
      return <span data-testid={id('end')}>{edit(end.text)}{end.tag ? <> <span className="projects-tag" data-testid={id('end-tag')}>{end.tag}</span></> : null}</span>;
    }
    case 'deadline': return <span data-testid={id('deadline')}>{deadlineText(row)}</span>;
    case 'scope': return <span data-testid={id('scope')}>{edit(scopeText(row, context.scope))}</span>;
    case 'remaining': return <span data-testid={id('remaining')}>{edit(remainingText(row, context.scope))}</span>;
    case 'rate': return <span data-testid={id('rate')}>{rateOf(row)}</span>;
    case 'people': return <span data-testid={id('people')}>{peopleText(row)}</span>;
    case 'work': return <span data-testid={id('work')}>{workText(row, context.scope)}</span>;
    case 'next': return <span data-testid={id('next')}>{nextMilestoneCell(row, context.today)}</span>;
    case 'depsOpen': return <span data-testid={id('depsOpen')}>{row.dependenciesOpen ?? '—'}</span>;
    case 'notes': return <span data-testid={id('notes')}>{row.noteCount === null ? '—' : row.noteCount > 0 ? `⚠ ${row.noteCount}` : '0'}</span>;
    case 'refs': return <span data-testid={id('refs')}>{edit(row.epic ?? '—')}</span>; // OWN-D44: the Epic column
    case 'tags': return <span data-testid={id('tags')}>{edit(row.tags.length > 0 ? row.tags.join(', ') : '—')}</span>;
    case 'updated': return <span data-testid={id('updated')}>{formatDate(row.updatedAt.slice(0, 10))}</span>;
    default: return null;
  }
}

/** Column widths in pixels (UI-925, R1SC-D3): the Title column is 278 px as UI-300 says; no column takes its width from the text in it. */
const WIDTH: Record<ColumnKey, number> = {
  title: 278, key: 170, group: 150, goals: 220, status: 110, lifecycle: 110, health: 110, type: 90, start: 110, end: 260, deadline: 170, scope: 120, remaining: 120,
  rate: 120, people: 150, work: 120, next: 240, depsOpen: 110, notes: 90, refs: 150, tags: 150, updated: 120,
};

/** OWN-D112: an editor needs more room than the value it edits; the wider columns are there from the start, so nothing moves when one opens. */
const EDIT_WIDTH: Partial<Record<ColumnKey, number>> = { status: 130, lifecycle: 130, health: 170, start: 200, scope: 170, remaining: 170, refs: 170, tags: 200, group: 200 };

/** The plain text a cell shows in its tooltip when the text can be cut by the column's width (UI-925). */
function hoverText(key: ColumnKey, row: ProjectRow, goalNames: ReadonlyMap<string, string>, today: string | undefined): string | undefined {
  switch (key) {
    case 'title': return row.planTitle && row.planTitle !== row.title ? `${row.title} (${row.planTitle})` : row.title;
    case 'goals': return row.goalIds.map((id) => goalNames.get(id) ?? id).join(', ');
    case 'group': return row.groupName ?? undefined;
    case 'end': return endText(row).text;
    case 'deadline': return deadlineText(row);
    case 'next': return nextMilestoneCell(row, today);
    case 'scope': case 'remaining': return fromTasks(row) ? 'From the tasks' : undefined;
    default: return undefined;
  }
}

const NUMERIC: ReadonlySet<ColumnKey> = new Set(['scope', 'remaining', 'work', 'depsOpen', 'notes']);

export interface ProjectsTableProps {
  rows: ProjectRow[];
  columns: ColumnKey[];
  sort: SortState | null;
  onSortChange: (sort: SortState | null) => void;
  groupBy: GroupBy;
  collapsed: ReadonlySet<string>;
  onToggleGroup: (key: string) => void;
  goals: ReadonlyMap<string, GoalInfo>;
  goalList: GroupContext['goals'];
  scope: ScopeContext;
  /** OWN-D112: null for a reader who may not write. */
  actions?: RowActions | null;
  /** The Select column of the bulk edit; null where there is none (Home, the Legacy preset, a reader who may not write). */
  selection?: Selection | null;
}

export function ProjectsTable({ rows, columns, sort, onSortChange, groupBy, collapsed, onToggleGroup, goals, goalList, scope, actions = null, selection = null }: ProjectsTableProps) {
  const navigate = useNavigate();
  const goalNames = useMemo(() => new Map([...goals.values()].map((goal): [string, string] => [goal.id, goal.name])), [goals]);
  const context: Context = { goals, scope, actions, today: useToday(columns.includes('next')).data };
  const values: Column<ProjectRow>[] = columns.map((key) => ({
    key,
    header: key === 'scope' ? (scope.units === 'hours' ? 'Scope (hours)' : 'Scope (days)') : COLUMN_LABEL[key],
    numeric: NUMERIC.has(key),
    width: actions ? EDIT_WIDTH[key] ?? WIDTH[key] : WIDTH[key],
    title: (row) => hoverText(key, row, goalNames, context.today) ?? '',
    sortValue: (row) => sortValueOf(key, row, goalNames),
    render: (row, groupKey) => cell(key, row, context, groupKey, groupBy),
  }));
  const onDelete = selection ? actions?.onDelete : null;
  const defs: Column<ProjectRow>[] = [
    ...(selection ? [{
      key: 'select', width: 56,
      header: <label className="projects-select"><input type="checkbox" data-testid="projects-select-all" checked={selection.all} ref={(box) => { if (box) box.indeterminate = selection.chosen.length > 0 && !selection.all; }} onChange={selection.toggleAll} /><span className="sr-only">Select all projects shown</span></label>,
      render: (row: ProjectRow) => <label className="projects-select"><input type="checkbox" data-testid={`projects-select-${row.key}`} checked={selection.has(row.id)} onChange={() => selection.toggle(row.id)} /><span className="sr-only">Select {row.title}</span></label>,
    }] : []),
    ...values,
    ...(onDelete ? [{
      key: 'actions', header: 'Actions', width: 100,
      render: (row: ProjectRow) => <Button size="sm" aria-label={`Delete project ${row.title}`} testId={`projects-delete-${row.key}`} onClick={(event) => onDelete(row, event.currentTarget)}>Delete</Button>,
    }] : []),
  ];
  const groupContext: GroupContext = { goals: goalList };
  const order = groupOrder(rows, groupBy, groupContext);
  const names = new Map(order.map((key): [string, string] => [key, groupName(key, groupBy, rows, groupContext)]));
  // one write at a time over the whole table: two cells of a row write one record, each with the version the last one left
  const table = (
    <DataTable
      columns={defs}
      rows={rows}
      rowKey={(row) => row.id}
      rowTestId={(row) => `projects-row-${row.key}`}
      caption="Projects, in plan order unless a column sorts them"
      testId="projects-table"
      regionLabel="Projects table"
      sort={sort}
      onSortChange={onSortChange}
      onRowClick={(row) => void navigate(`/projects/${row.key}`)}
      grouping={groupBy === 'none' ? undefined : {
        of: (row) => groupKeysOf(row, groupBy),
        order,
        collapsed,
        onToggle: onToggleGroup,
        testId: (key) => `projects-group-${slug(names.get(key) ?? key)}`,
        heading: (key, count) => <><span>{names.get(key) ?? key}</span><span className="muted"> ({count})</span></>,
      }}
    />
  );
  return <SaveTurns><EditGroup>{table}</EditGroup></SaveTurns>;
}
