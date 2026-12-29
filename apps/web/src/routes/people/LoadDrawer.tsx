// UI-465, OWN-D141: the drawer of one Load cell: the person's allocated share of the month, and each project behind it with its days and its share. The
// owner and a planner change the allocation there. An allocation belongs to the whole project (OWN-D128) and the drawer says so; what a change does is
// the server's preview (OWN-D123), here in words and, through `onPreview`, in the table. The test ids are those of the popover it replaced.
import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { Link } from 'react-router';
import { Drawer, useToasts } from '../../components/index.ts';
import { EditGroup, entryFailure } from '../../components/entry/index.ts';
import type { PreviewData } from '../../components/entry/index.ts';
import type { Written } from '../../api/writes.ts';
import { AllocationEdit } from '../project/AllocationEdit.tsx';
import { allocationSentences } from '../person/effect.ts';
import type { CellChange, LoadView } from '../team/capacityForm.ts';
import { allocatedText, availableText, awayInMonth, capacityInMonthText, cellContributions, cellPauses, contributionText, editableAssignment, idleMonthText, shareText, workText } from './load.ts';
import type { LoadData, LoadMonth, LoadRow, UnitContext } from './load.ts';

interface Props {
  data: LoadData;
  row: LoadRow;
  month: LoadMonth;
  index: number;
  units: UnitContext;
  id: string;
  /** Whether the reader may change an allocation. */
  writer: boolean;
  view: LoadView;
  /** The figure of this cell after the change being typed. */
  change: CellChange | undefined;
  onPreview: (data: PreviewData | null) => void;
  /** How many saves are under way: the page does not leave the cell while there is one. */
  saving: RefObject<number>;
  onClose: () => void;
}

export function LoadDrawer({ data, row, month, index, units, id, writer, view, change, onPreview, saving, onClose }: Props) {
  const contributions = cellContributions(data, row, month.ym);
  const pauses = cellPauses(data, row, month.ym);
  const pausedOf = (assignmentId: string | null) => pauses.find((p) => p.assignmentId === assignmentId)?.pausedDays ?? 0;
  const fullyPaused = pauses.filter((p) => !contributions.some((c) => c.assignmentId === p.assignmentId));
  const away = awayInMonth(row, index);
  const editable = writer && contributions.some((c) => editableAssignment(c) !== null);

  // UC-38: a save in flight may still be refused, and the refusal is said at its field, so the drawer stays until the server has answered (`Load.tsx`)
  const saved = useRef<string | null>(null);
  // OWN-D150 (h): a filter can still take the person, and with them this drawer, out of the table while the save is under way. A refusal that arrives then
  // has no field to be said at, so it is said in a toast that stays until it is dismissed.
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const toasts = useToasts();
  const during = (assignmentId: string, project: string) => async (work: Promise<Written>): Promise<Written> => {
    saving.current += 1;
    saved.current = assignmentId;
    try { return await work; } catch (error) {
      if (!here.current) toasts.push({ id: `load-refused-${assignmentId}`, kind: 'error', testId: 'toast-load-refused', durationMs: null, body: `The allocation of ${row.name} on ${project} was not saved: ${entryFailure(error, { noun: 'allocation', action: 'save' }).message}` });
      throw error;
    } finally { saving.current -= 1; }
  };
  // a project can leave the month with its new allocation (it ends earlier, or adds no work any more): the keyboard goes to the drawer's heading
  const shown = contributions.map((c) => c.assignmentId).join(',');
  useEffect(() => {
    if (saved.current === null || shown.split(',').includes(saved.current)) return;
    saved.current = null;
    if (document.activeElement === null || document.activeElement === document.body) document.getElementById(id)?.querySelector<HTMLElement>('h2')?.focus();
  }, [shown, id]);

  const name = (label: string, projectKey: string | undefined) => (projectKey ? <Link to={`/projects/${projectKey}`}>{label}</Link> : label);
  return (
    <Drawer
      open
      id={id}
      title={`${row.name} · ${month.label}`}
      testId="load-popover"
      closeTestId="load-popover-close"
      data={{ 'data-person': row.personId, 'data-month': month.ym }}
      onClose={onClose}
    >
      {!row.assigned[index] ? (
        <p data-testid="load-popover-empty">No assignments this month</p>
      ) : (
        <>
          <dl className="load-drawer-facts">
            <div>
              <dt>Allocated</dt>
              <dd>
                <span data-testid="load-popover-allocated">{allocatedText(row, index)} of their capacity</span>
                {change ? <strong data-testid="load-popover-after"> → {change.availableDaysAfter === 0 ? 'not available' : `${change.after.toFixed(1)}%`} after the change</strong> : null}
              </dd>
            </div>
            <div><dt>Work</dt><dd data-testid="load-popover-work">{workText(row.workDays[index] ?? 0, units)} (capacity {availableText(row.availableDays[index] ?? 0, units)})</dd></div>
            <div><dt>Capacity</dt><dd data-testid="load-popover-availability">{capacityInMonthText(row, index)}</dd></div>
          </dl>
          {editable ? <p className="load-drawer-note" data-testid="load-popover-whole">An allocation counts for the whole project. A change here applies to every month of the project, not only to {month.label}.</p> : null}
          {contributions.length > 0 || fullyPaused.length > 0 ? (
            <EditGroup>
              <ul className="load-contributions" aria-label="Contributions">
                {contributions.map((c, i) => {
                  const text = contributionText(c, units, pausedOf(c.assignmentId), away);
                  const share = shareText(c, month);
                  const assignment = writer ? editableAssignment(c) : null;
                  const key = c.projectKey ?? (c.restricted ? 'restricted' : 'other');
                  return (
                    <li key={c.assignmentId ?? `restricted-${i}`}>
                      <div data-testid={`load-popover-item-${key}`}><strong>{name(text.name, c.projectKey)}</strong> — {text.detail}</div>
                      {share ? <div className="muted" data-testid={`load-popover-share-${key}`}>{share}</div> : null}
                      {assignment ? (
                        <div className="load-drawer-edit">
                          <span aria-hidden="true">Allocation on the project</span>
                          <AllocationEdit
                            assignment={assignment}
                            label={`allocation of ${row.name} on ${text.name}`}
                            testId={`load-allocation-${assignment.id}`}
                            display={`${assignment.allocationPercent}%`}
                            projectId=""
                            say={(preview) => allocationSentences(preview.impact?.load, { id: row.personId, name: row.name }, view)}
                            onPreview={onPreview}
                            during={during(assignment.id, text.name)}
                          />
                        </div>
                      ) : null}
                    </li>
                  );
                })}
                {fullyPaused.map((p) => (
                  <li key={`paused-${p.assignmentId ?? p.projectId}`} data-testid={`load-popover-paused-${p.projectKey ?? 'other'}`}><strong>{name(p.label, p.projectKey)}</strong> — {idleMonthText(p, data.contributions ?? [], row.availableDays[index], away)}</li>
                ))}
              </ul>
            </EditGroup>
          ) : null}
        </>
      )}
    </Drawer>
  );
}
