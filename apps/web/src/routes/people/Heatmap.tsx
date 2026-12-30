// P7: the load table, "heatmap" (UI 4.5.1, UI-460, UI-477, UI-033): people down, months across; a cell is the person's allocated
// percentage of their available time, coloured by the server's band (the number and the cell's accessible name say what the colour says;
// the ▲ marks were removed by owner decision, 2026-12-20). Each cell is a button in a roving-tabindex grid (arrows move, Enter opens the drawer of the cell (UI-465, OWN-D141), Esc
// closes it and focus returns to the cell, S07-4). The person's name is a link to their page.
import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, RefObject } from 'react';
import { Link } from 'react-router';
import { availabilityText, cellKey, cellLabel, previewLabel, previewText, cellText, nextCell, overCount, resolveOpenCell } from './load.ts';
import { LoadDrawer } from './LoadDrawer.tsx';
import type { CellChange, LoadView } from '../team/capacityForm.ts';
import { personHref } from '../team/team.ts';
import { Button } from '../../components/index.ts';
import type { PreviewData } from '../../components/entry/index.ts';
import { isShortcut } from '../../components/shortcuts.ts';
import type { GridPos, LoadData, LoadRow, OpenCell, UnitContext } from './load.ts';

interface Props {
  data: LoadData;
  today: string | null;
  highlight: string | null;
  units: UnitContext;
  /** What of the plan the table shows: its months, and whether it leaves projects out. */
  view: LoadView;
  /** OWN-D132, OWN-D141: the figures the capacity or the allocation being edited would give, by `cellKey`; shown in place of the saved ones until it is saved or dropped. */
  preview?: ReadonlyMap<string, CellChange>;
  /** Opens the Capacity dialog of a row; left out for a reader who may not edit capacity. */
  onCapacity?: ((row: LoadRow, trigger: HTMLElement) => void) | undefined;
  /** OWN-D141: whether the reader may change an allocation in the drawer, and where the server's answer about it goes. Keep `onPreview` stable. */
  writer: boolean;
  onPreview: (data: PreviewData | null) => void;
  /** Runs what leaves the open cell: not while a save is under way, and after the question when an edit is not saved. */
  leave: (go: () => void) => void;
  saving: RefObject<number>;
}

export function Heatmap({ data, today, highlight, units, view, preview, onCapacity, writer, onPreview, leave, saving }: Props) {
  const rows = data.rows;
  const cols = data.months.length;
  const [active, setActive] = useState<GridPos>({ row: 0, col: 0 });
  // UC-40: the open drawer is keyed by person and month, not by row and column number: when the plan changes in the background (a
  // person added, the order changed) it still shows the same person and month, and it closes when that cell is no longer in the table.
  const [open, setOpen] = useState<OpenCell | null>(null);
  const openPos = resolveOpenCell(open, rows, data.months);
  const cells = useRef(new Map<string, HTMLButtonElement>());
  const wrapRef = useRef<HTMLDivElement>(null);
  const drawerId = useId();
  const key = (pos: GridPos) => cellKey(rows[pos.row]?.key ?? '', data.months[pos.col]?.ym ?? '');
  const gone = open !== null && openPos === null;
  useEffect(() => {
    if (!gone) return;
    setOpen(null);
    if (document.activeElement === null || document.activeElement === document.body) wrapRef.current?.focus();
  }, [gone]);
  const close = (cell: OpenCell) => { setOpen(null); cells.current.get(cellKey(cell.rowKey, cell.ym))?.focus(); };

  const current = { row: Math.min(active.row, Math.max(rows.length - 1, 0)), col: Math.min(active.col, Math.max(cols - 1, 0)) };
  const todayYm = today ? today.slice(0, 7) : null;

  useEffect(() => {
    if (!highlight) return;
    const column = data.months.findIndex((month) => month.ym === highlight);
    const header = wrapRef.current?.querySelector<HTMLElement>(`[data-month-ym="${highlight}"]`);
    if (column >= 0 && header && typeof header.scrollIntoView === 'function') header.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [highlight, data.months]);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, pos: GridPos) => {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      leave(() => close(open));
      return;
    }
    if (!isShortcut('load.move', event) && !isShortcut('load.rowEnds', event) && !isShortcut('load.gridEnds', event)) return;
    const next = nextCell(pos, event.key, rows.length, cols, event.ctrlKey || event.metaKey);
    if (!next) return;
    event.preventDefault();
    setActive(next);
    cells.current.get(key(next))?.focus();
  };

  const openRow = openPos ? rows[openPos.row] : undefined;
  const openMonth = openPos ? data.months[openPos.col] : undefined;

  return (
    <>
    <div className="load-heatmap-wrap table-wrap" ref={wrapRef} data-shortcuts="load" role="region" aria-label="Load by person and month" tabIndex={0}>
      <table className="load-heatmap" role="grid" aria-label="Allocated percentage of available working days, by person and month" data-testid="load-heatmap">
        <thead>
          <tr role="row">
            <th scope="col" className="load-corner">Person</th>
            {data.months.map((month) => (
              <th
                key={month.ym}
                scope="col"
                className="load-month"
                data-testid={`load-month-${month.ym}`}
                data-month-ym={month.ym}
                data-today={month.ym === todayYm ? 'true' : undefined}
                data-highlight={highlight === month.ym ? 'true' : undefined}
                title={month.fiscalLabel}
              >
                {month.label}
                {month.ym === todayYm ? <span className="sr-only"> (this month)</span> : null}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={row.key} role="row" data-testid={`load-row-${row.personId}`}>
              <th scope="row" className="load-person">
                <div className="load-person-box"><div>
                <Link to={personHref(row.personId)} className="load-person-name" data-testid={`load-person-${row.personId}`}>{row.name}</Link>
                {row.kind === 'placeholder' ? <span className="load-person-kind"> planned hire</span> : null}
                {row.kind === 'project-manager' ? <span className="load-person-kind"> project manager</span> : null}
                <span className="load-person-avail" data-testid={`load-availability-${row.personId}`}>{availabilityText(row.availabilityToday)}</span>
                </div>
                {onCapacity ? <Button size="sm" variant="ghost" aria-label={`Capacity… of ${row.name}`} testId={`load-button-capacity-${row.personId}`} onClick={(event) => onCapacity(row, event.currentTarget)}>Capacity…</Button> : null}
                </div>
              </th>
              {data.months.map((month, c) => {
                const change = preview?.get(cellKey(row.key, month.ym));
                const band = change?.bandAfter ?? row.band[c] ?? 'none';
                const pos = { row: r, col: c };
                const isOpen = openPos?.row === r && openPos.col === c;
                return (
                  <td key={month.ym} role="gridcell" className="load-td" data-today={month.ym === todayYm ? 'true' : undefined} data-highlight={highlight === month.ym ? 'true' : undefined}>
                    <button
                      type="button"
                      ref={(node) => { const name = cellKey(row.key, month.ym); if (node) cells.current.set(name, node); else cells.current.delete(name); }}
                      className="load-cell"
                      data-testid={`load-cell-${row.personId}-${month.ym}`}
                      data-band={band}
                      data-preview={change ? 'true' : undefined}
                      data-assigned={row.assigned[c] ? 'true' : 'false'}
                      tabIndex={current.row === r && current.col === c ? 0 : -1}
                      aria-label={change ? previewLabel(row, month, c, change) : cellLabel(row, month, c, data.bands)}
                      aria-haspopup="dialog"
                      aria-expanded={isOpen}
                      aria-controls={isOpen ? drawerId : undefined}
                      onFocus={() => setActive(pos)}
                      onClick={() => { setActive(pos); const cell = { rowKey: row.key, ym: month.ym }; leave(() => { if (isOpen) close(cell); else setOpen(cell); }); }}
                      onKeyDown={(event) => onKeyDown(event, pos)}
                    >
                      <span aria-hidden="true">{change ? previewText(change) : cellText(row, c)}</span>
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr role="row">
            <th scope="row" className="load-person">People over 110%</th>
            {data.months.map((month, c) => {
              const count = overCount(data, c);
              return (
                <td key={month.ym} role="gridcell" className="load-over-count" data-testid={`load-over-${month.ym}`} data-count={count} data-today={month.ym === todayYm ? 'true' : undefined} data-highlight={highlight === month.ym ? 'true' : undefined}>
                  {count > 0 ? <>{count}<span className="sr-only"> over-allocated</span></> : <span aria-label="none">—</span>}
                </td>
              );
            })}
          </tr>
        </tfoot>
      </table>
    </div>
      {open && openPos && openRow && openMonth ? (
        <LoadDrawer key={key(openPos)} data={data} row={openRow} month={openMonth} index={openPos.col} units={units} id={drawerId} writer={writer} view={view} change={preview?.get(key(openPos))} onPreview={onPreview} saving={saving} onClose={() => leave(() => close(open))} />
      ) : null}
    </>
  );
}
