// R3-WHATIF: each person's load by month, now and with the what-if starts. The figures, their rounding, the colours and the rule of over-allocation are the
// Workload page's (`plan.load` and the server's preview); a figure that changes shows both, so the change is never said by colour alone.
// Owner 2026-12-29: everyone is listed unless the box is cleared, and a cell opens the drawer of the Workload page (what the person works on that month
// and their allocation on each project), read-only here. The cells are the same roving-tabindex grid: arrows move, Enter opens, Esc closes.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { useSettings } from '../../api/queries.ts';
import { Legend } from '../../components/index.ts';
import { isShortcut } from '../../components/shortcuts.ts';
import { usePrefs } from '../../shell/prefs.ts';
import { LoadDrawer } from '../workload/LoadDrawer.tsx';
import { cellKey, legendBands, nextCell, resolveOpenCell } from '../workload/load.ts';
import type { GridPos, LoadData, OpenCell } from '../workload/load.ts';
import type { CellChange } from '../team/capacityForm.ts';
import { compareLabel, whatIfMonth } from './whatif.ts';
import type { Compare } from './whatif.ts';
import '../workload/load.css';

const NO_PREVIEW = () => undefined;

export function LoadCompare({ compare, data, after, changes, today, moved, known }: { compare: Compare; /** The load as the plan is now. */ data: LoadData; /** The load with the what-if starts, as the server answered: the drawer of a cell shows its projects (owner 2026-12-30). */ after: LoadData | null; /** The cells the what-if starts change, as the server answered. */ changes: readonly CellChange[]; today: string | null; /** There are what-if starts. */ moved: boolean; /** The server has answered about them. */ known: boolean }) {
  const [everyone, setEveryone] = useState(true);
  const rows = everyone ? compare.rows : compare.rows.filter((row) => row.changed);
  const nothing = !moved ? 'Change a start date to compare the load.' : known ? "No one's load changes in these months." : 'The load with the what-if starts is not known yet.';
  const bands = data.bands;

  const settings = useSettings();
  const prefs = usePrefs();
  const units = useMemo(() => ({ units: prefs.units ?? settings.data?.unitDisplay ?? 'days', hoursPerDay: settings.data?.hoursPerDay ?? 7.5 }), [prefs.units, settings.data?.unitDisplay, settings.data?.hoursPerDay]);
  const view = useMemo(() => ({ months: compare.months.map((month) => month.ym), filtered: false }), [compare.months]);
  const saving = useRef(0); // nothing is saved from this drawer

  const cols = compare.months.length;
  const [active, setActive] = useState<GridPos>({ row: 0, col: 0 });
  // keyed by person and month, as on Workload: the drawer follows its cell when the rows change and closes when the cell leaves the table
  const [open, setOpen] = useState<OpenCell | null>(null);
  const openPos = resolveOpenCell(open, rows, compare.months);
  const cells = useRef(new Map<string, HTMLButtonElement>());
  const wrapRef = useRef<HTMLDivElement>(null);
  const drawerId = useId();
  const gone = open !== null && openPos === null;
  useEffect(() => {
    if (!gone) return;
    setOpen(null);
    if (document.activeElement === null || document.activeElement === document.body) wrapRef.current?.focus();
  }, [gone]);
  const close = (cell: OpenCell) => { setOpen(null); cells.current.get(cellKey(cell.rowKey, cell.ym))?.focus(); };
  const current = { row: Math.min(active.row, Math.max(rows.length - 1, 0)), col: Math.min(active.col, Math.max(cols - 1, 0)) };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, pos: GridPos) => {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      close(open);
      return;
    }
    if (!isShortcut('load.move', event) && !isShortcut('load.rowEnds', event) && !isShortcut('load.gridEnds', event)) return;
    const next = nextCell(pos, event.key, rows.length, cols, event.ctrlKey || event.metaKey);
    if (!next) return;
    event.preventDefault();
    setActive(next);
    cells.current.get(cellKey(rows[next.row]?.key ?? '', compare.months[next.col]?.ym ?? ''))?.focus();
  };
  const openRow = open && openPos ? data.rows.find((row) => row.key === open.rowKey) : undefined;
  const openMonth = openPos ? compare.months[openPos.col] : undefined;
  // every cell the server lists as changed, also one whose whole-number figure in the grid stays the same: the drawer reads to one decimal
  const openChange = openRow && openMonth ? changes.find((cell) => cell.personId === openRow.personId && cell.ym === openMonth.ym) : undefined;

  const shown = openRow && openMonth && after ? whatIfMonth(data, after, openRow, openMonth.ym, openChange) : null;

  return (
    <section aria-labelledby="whatif-load-title" data-testid="whatif-load-section">
      <div className="whatif-load-head">
        <h2 id="whatif-load-title">Load by month</h2>
        <label className="whatif-everyone"><input type="checkbox" data-testid="whatif-input-everyone" checked={everyone} onChange={(event) => setEveryone(event.target.checked)} /> <span>Show everyone</span></label>
      </div>
      <p className="muted">How much of each person&apos;s time is allocated, on average over the working days they are available, now → with the what-if starts. Every project counts, whatever the filter shows.</p>
      {rows.length === 0 ? <p data-testid="whatif-load-none">{nothing}</p> : (
        <>
          <div className="load-legend"><Legend label="Load bands" items={legendBands(bands).map((item) => ({ key: item.band, label: item.label, color: item.color }))} testId="whatif-load-legend" /></div>
          <div className="load-heatmap-wrap table-wrap" ref={wrapRef} data-shortcuts="load" role="region" aria-label="Load by person and month, now and with the what-if starts" tabIndex={0}>
            <table className="load-heatmap whatif-load" role="grid" aria-label="Allocated percentage of available working days, now and with the what-if starts" data-testid="whatif-load-table">
              <thead>
                <tr role="row">
                  <th scope="col" className="load-corner">Person</th>
                  {compare.months.map((month) => <th key={month.ym} scope="col" className="load-month" data-today={today?.slice(0, 7) === month.ym ? 'true' : undefined} title={month.fiscalLabel}>{month.label}</th>)}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, r) => (
                  <tr key={row.key} role="row" data-testid={`whatif-load-row-${row.id}`}>
                    <th scope="row" className="load-person"><span className="load-person-name">{row.name}</span>{row.kind === 'placeholder' ? <span className="load-person-kind"> planned hire</span> : row.kind === 'project-manager' ? <span className="load-person-kind"> project manager</span> : null}</th>
                    {row.cells.map((cell, c) => {
                      const pos = { row: r, col: c };
                      const isOpen = openPos?.row === r && openPos.col === c;
                      return (
                        <td key={cell.ym} role="gridcell" className="load-td">
                          <button
                            type="button"
                            ref={(node) => { const name = cellKey(row.key, cell.ym); if (node) cells.current.set(name, node); else cells.current.delete(name); }}
                            className="load-cell whatif-cell"
                            data-band={cell.band}
                            data-changed={cell.changed ? 'true' : undefined}
                            data-over={cell.becomesOver ? 'becomes' : cell.endsOver ? 'ends' : undefined}
                            data-testid={`whatif-cell-${row.id}-${cell.ym}`}
                            tabIndex={current.row === r && current.col === c ? 0 : -1}
                            aria-haspopup="dialog"
                            aria-expanded={isOpen}
                            aria-controls={isOpen ? drawerId : undefined}
                            onFocus={() => setActive(pos)}
                            onClick={() => { setActive(pos); const one = { rowKey: row.key, ym: cell.ym }; if (isOpen) close(one); else setOpen(one); }}
                            onKeyDown={(event) => onKeyDown(event, pos)}
                          >
                            <span aria-hidden="true">{cell.changed ? `${cell.before} → ${cell.after}` : cell.after}{cell.becomesOver ? <span className="whatif-over">now over</span> : cell.endsOver ? <span className="whatif-over">no longer over</span> : null}</span>
                            <span className="sr-only">{compareLabel(row.name, compare.months[c]?.label ?? cell.ym, cell)}</span>
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr role="row">
                  <th scope="row" className="load-person">People over 110%{everyone ? '' : ' (everyone)'}</th>
                  {compare.over.map((month) => <td key={month.ym} role="gridcell" className="load-over-count" data-testid={`whatif-over-${month.ym}`}>{month.before === month.after ? month.after : `${month.before} → ${month.after}`}</td>)}
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}
      {open && openPos && openRow && openMonth ? (
        <LoadDrawer key={cellKey(open.rowKey, open.ym)} data={shown && after ? after : data} row={shown?.row ?? openRow} month={openMonth} index={shown?.index ?? openPos.col} units={units} id={drawerId} writer={false} view={view} change={openChange} changeWords="with the what-if starts" whatIf={shown?.month} onPreview={NO_PREVIEW} saving={saving} onClose={() => close(open)} />
      ) : null}
    </section>
  );
}
