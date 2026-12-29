// R1-SIZE: the Scope and End date drawer (UI-365), read-only in every release (Y13: no Apply, no input). It shows `plan.sizing`, the
// breakdown behind the panel of UI-367, in three sections. The explain buttons (kinds size, rate, finish) are not built: R3-EXPLAIN is withdrawn (OWN-D138).
import { formatDate } from '../../dates.ts';
import { Chip, Drawer, ErrorState, LoadingState } from '../../components/index.ts';
import type { ProjectDrawerProps } from './drawers.tsx';
import { Behind } from './Behind.tsx';
import { useProjectSizing } from './queries.ts';
import { drawerEnd, drawerPeople, drawerScope } from './project.ts';
import type { Sizing } from './project.ts';

export const SIZE_OPENER_ID = 'project-size-open';

/** Closing returns focus to the button that opened the drawer (the shared Drawer only restores it when `open` flips to false). */
export function closeToOpener(openerId: string, onClose: () => void): () => void {
  return () => { onClose(); document.getElementById(openerId)?.focus(); };
}

function Body({ sizing, bundle, units }: { sizing: Sizing; bundle: ProjectDrawerProps['bundle']; units: ProjectDrawerProps['units'] }) {
  const scope = drawerScope(sizing, units);
  const people = drawerPeople(sizing);
  const end = drawerEnd(sizing, { milestones: bundle.milestones, workDoneNotClosed: false });
  return (
    <>
      <section data-testid="project-size-section-scope" aria-labelledby="project-size-scope-title" className="size-section">
        <h3 id="project-size-scope-title" className="project-subtitle">Scope</h3>
        {scope.note ? <p className="muted">{scope.note}</p> : null}
        {scope.tasks.length > 0 ? (
          <div className="table-wrap" role="region" aria-label="Tasks counted in the Scope" tabIndex={0}>
            <table className="table" data-testid="project-size-scope-tasks">
              <caption className="sr-only">Tasks counted in the Scope</caption>
              <thead><tr><th scope="col">Task</th><th scope="col">Days</th><th scope="col">Done</th></tr></thead>
              <tbody>
                {scope.tasks.map((task) => (
                  <tr key={task.id} data-testid={`project-size-task-${task.id}`}>
                    <td>{task.name}</td>
                    <td>{task.unsized ? <Chip variant="warn">{task.days}</Chip> : task.days}</td>
                    <td>{task.done}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {scope.totals.length > 0 ? (
          <dl className="size-facts" data-testid="project-size-scope-totals">
            {scope.totals.map((total) => (
              <div key={total.key} className="size-fact" data-testid={`project-size-scope-${total.key}`}><dt>{total.label}</dt><dd>{total.value}</dd></div>
            ))}
          </dl>
        ) : null}
        {scope.band ? (
          <p data-testid="project-size-scope-band">Band <Chip>{scope.band.size}</Chip> <span className="muted">{scope.band.bounds}</span></p>
        ) : null}
      </section>

      <section data-testid="project-size-section-people" aria-labelledby="project-size-people-title" className="size-section">
        <h3 id="project-size-people-title" className="project-subtitle">People</h3>
        {people.rows.length === 0 ? <p className="muted">No one allocated yet</p> : (
          <div className="table-wrap" role="region" aria-label="People on the project" tabIndex={0}>
            <table className="table" data-testid="project-size-people-table">
              <caption className="sr-only">People, their Allocation and Capacity, and what each adds to the rate</caption>
              <thead><tr><th scope="col">Person</th><th scope="col">Allocation</th><th scope="col">Capacity</th><th scope="col">Adds</th></tr></thead>
              <tbody>
                {people.rows.map((row) => (
                  <tr key={row.assignmentId} className={row.muted ? 'size-muted' : undefined} data-testid={`project-size-person-${row.personId}`}>
                    <th scope="row">{row.name}</th>
                    <td>{row.allocation}</td>
                    <td>{row.availability}{row.note ? <span className="muted size-period"> {row.note}</span> : null}</td>
                    <td>{row.contribution}</td>
                  </tr>
                ))}
              </tbody>
              {people.total !== null ? (
                <tfoot><tr data-testid="project-size-people-total"><th scope="row">Total</th><td /><td /><td>{people.total}</td></tr></tfoot>
              ) : null}
            </table>
          </div>
        )}
      </section>

      <section data-testid="project-size-section-enddate" aria-labelledby="project-size-end-title" className="size-section">
        <h3 id="project-size-end-title" className="project-subtitle">End date</h3>
        {end.missing ? <p data-testid="project-size-missing"><strong>Missing:</strong> {end.missing}</p> : null}
        <dl className="size-facts" data-testid="project-size-enddate-facts">
          {end.rows.map((row) => (
            <div key={row.key} className="size-fact" data-testid={`project-size-end-${row.key}`}><dt>{row.label}</dt><dd>{row.value}</dd></div>
          ))}
        </dl>
        {sizing.waits.length > 0 ? (
          <div className="table-wrap" role="region" aria-label="Waits in the End date" tabIndex={0}>
            <table className="table" data-testid="project-size-waits">
              <caption className="sr-only">Waits: the allocated people do no work on these days</caption>
              <thead><tr><th scope="col">Wait</th><th scope="col">Start</th><th scope="col">End</th><th scope="col">Working days</th></tr></thead>
              <tbody>
                {sizing.waits.map((wait) => (
                  <tr key={wait.waitId} data-testid={`project-size-wait-${wait.waitId}`}>
                    <th scope="row">{wait.name}</th><td>{formatDate(wait.firstDay)}</td><td>{formatDate(wait.endDate)}</td><td>{wait.days}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>
    </>
  );
}

export function SizeDrawer({ projectKey, bundle, units, onClose }: ProjectDrawerProps) {
  const sizing = useProjectSizing(projectKey, true);
  const close = closeToOpener(SIZE_OPENER_ID, onClose);
  return (
    <Drawer open title="Scope and End date" onClose={close} testId="drawer-size">
      {sizing.data === undefined // OWN-D17: a failed background re-fetch keeps the drawer content
        ? (sizing.isError ? <ErrorState area="size" error={sizing.error} onRetry={() => void sizing.refetch()} /> : <LoadingState area="size" rows={3} label="Loading" />)
        : <><Behind query={sizing} testId="size-behind" /><Body sizing={sizing.data} bundle={bundle} units={units} /></>}
    </Drawer>
  );
}
