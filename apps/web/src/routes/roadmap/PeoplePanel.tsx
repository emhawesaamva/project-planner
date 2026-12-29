// R3-COMFORT (OWN-D142): the people on a project, edited from its Roadmap row. A panel beside the chart (never inside it: the chart's keys must not see the
// forms) that lists them; adding, editing and removing are the dialogs of the project page, so the rules, the refusals and the words are the same. It is not
// modal, so the chart that redraws and the Undo of the toast stay in reach. The preview line also says whose load changes; both come from `changes.preview`.
import { useRef, useState } from 'react';
import { Button, Chip, DataTable, Drawer, EmptyState, ErrorState, LoadingState } from '../../components/index.ts';
import type { Column } from '../../components/index.ts';
import { useOpenerFocus } from '../../components/entry/index.ts';
import { PeopleDialogs } from '../project/PeopleDialogs.tsx';
import type { PeopleDialogState } from '../project/PeopleDialogs.tsx';
import { allocationText } from '../project/assignmentForm.ts';
import { useProject } from '../project/queries.ts';
import { PLAN_LIFECYCLES } from '../project/project.ts';
import type { Assignment } from '../project/project.ts';
import { sayLoad } from '../project/statusInfo.ts';
import { endLine } from './barCard.ts';
import type { RoadmapProject } from './gantt.ts';

/** `project`: as it was when the panel opened, or as the chart shows it now. A filter may have taken its row away since. */
export function PeoplePanel({ project, onClose }: { project: RoadmapProject; onClose: () => void }) {
  const query = useProject(project.key);
  const bundle = query.data;
  const [dialog, setDialog] = useState<PeopleDialogState | null>(null);
  const addButton = useRef<HTMLButtonElement | null>(null);
  const remember = useOpenerFocus(dialog !== null, addButton);
  const open = (state: PeopleDialogState, trigger: HTMLElement) => { remember(trigger); setDialog(state); };
  // R4-HANDOVER (OWN-D156): on a project that is still planned (not closed)
  const canHandOver = bundle !== undefined && (PLAN_LIFECYCLES as readonly string[]).includes(bundle.project.lifecycle);
  const nameOf = (assignment: Assignment): string => bundle?.people.get(assignment.personId)?.name ?? '—';
  const columns: Column<Assignment>[] = [
    { key: 'person', header: 'Person', render: (a) => <span data-testid={`roadmap-people-person-${a.id}`}>{nameOf(a)}{bundle?.people.get(a.personId)?.kind === 'stakeholder' ? <> <Chip>Stakeholder</Chip></> : null}</span>, title: nameOf },
    { key: 'role', header: 'Role', render: (a) => a.role ?? <span className="muted">No role</span>, title: (a) => a.role ?? 'No role' },
    { key: 'allocation', header: 'Allocation %', numeric: true, render: (a) => <span data-testid={`roadmap-people-allocation-${a.id}`}>{a.allocationPercent === null ? <Chip variant="warn">No allocation</Chip> : allocationText(a.allocationPercent)}</span> },
    {
      key: 'actions',
      header: 'Actions',
      render: (a) => (
        <span className="gantt-people-actions">
          <Button size="sm" aria-label={`Edit ${nameOf(a)} on the project`} testId={`roadmap-people-edit-${a.id}`} onClick={(e) => open({ kind: 'edit', assignment: a, name: nameOf(a) }, e.currentTarget)}>Edit</Button>
          {canHandOver ? <Button size="sm" aria-label={`Hand over the work of ${nameOf(a)} on the project`} testId={`roadmap-people-handover-${a.id}`} onClick={(e) => open({ kind: 'handover', assignment: a, name: nameOf(a) }, e.currentTarget)}>Hand over…</Button> : null}
          <Button size="sm" variant="danger" aria-label={`Remove ${nameOf(a)} from the project`} testId={`roadmap-people-remove-${a.id}`} onClick={(e) => open({ kind: 'delete', assignment: a, name: nameOf(a) }, e.currentTarget)}>Remove</Button>
        </span>
      ),
    },
  ];
  return (
    <>
      <Drawer open title={`People on ${project.displayName}`} onClose={onClose} testId="roadmap-people-panel">
        <p className="muted" data-testid="roadmap-people-end">{endLine(project)}</p>
        {bundle === undefined // OWN-D17: a failed background re-fetch keeps the list
          ? (query.isError ? <ErrorState area="roadmap-people" error={query.error} onRetry={() => void query.refetch()} /> : <LoadingState area="roadmap-people" rows={3} label="Loading the people" />)
          : (
            <>
              <p className="gantt-people-bar"><Button ref={addButton} variant="primary" testId="roadmap-people-add" onClick={(e) => open({ kind: 'add' }, e.currentTarget)}>Add person</Button></p>
              {bundle.assignments.length === 0
                ? <EmptyState area="roadmap-people" title="No one is assigned yet" />
                : <DataTable columns={columns} rows={bundle.assignments} rowKey={(a) => a.id} caption={`People on ${project.displayName}`} testId="roadmap-people-table" rowTestId={(a) => `roadmap-people-row-${a.id}`} regionLabel="People table" />}
            </>
          )}
      </Drawer>
      {/* beside the panel, not in it: Esc in a dialog must not close the panel under it */}
      {bundle ? <PeopleDialogs state={dialog} projectId={bundle.project.id} assignments={bundle.assignments} dependencies={bundle.dependencies} canHandOver={canHandOver} onClose={() => setDialog(null)} say={sayLoad} /> : null}
    </>
  );
}
