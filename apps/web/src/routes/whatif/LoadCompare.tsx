// R3-WHATIF: each person's load by month, now and with the what-if starts. The figures, their rounding, the colours and the rule of over-allocation are the
// Load screen's (`plan.load` and the server's preview); a figure that changes shows both, so the change is never said by colour alone.
import { useState } from 'react';
import { Legend } from '../../components/index.ts';
import { legendBands } from '../people/load.ts';
import type { LoadData } from '../people/load.ts';
import { compareLabel } from './whatif.ts';
import type { Compare } from './whatif.ts';
import '../people/load.css';

export function LoadCompare({ compare, bands, today, moved, known }: { compare: Compare; bands: LoadData['bands']; today: string | null; /** There are what-if starts. */ moved: boolean; /** The server has answered about them. */ known: boolean }) {
  const [everyone, setEveryone] = useState(false);
  const rows = everyone ? compare.rows : compare.rows.filter((row) => row.changed);
  const nothing = !moved ? 'Change a start date to compare the load.' : known ? "No one's load changes in these months." : 'The load with the what-if starts is not known yet.';
  return (
    <section aria-labelledby="whatif-load-title" data-testid="whatif-load-section">
      <div className="whatif-load-head">
        <h2 id="whatif-load-title">Load by month</h2>
        <label className="whatif-everyone"><input type="checkbox" data-testid="whatif-input-everyone" checked={everyone} onChange={(event) => setEveryone(event.target.checked)} /> <span>Show everyone</span></label>
      </div>
      <p className="muted">The share of each person&apos;s capacity that is allocated, now → with the what-if starts. Every project counts, whatever the filter shows.</p>
      {rows.length === 0 ? <p data-testid="whatif-load-none">{nothing}</p> : (
        <>
          <div className="load-legend"><Legend label="Load bands" items={legendBands(bands).map((item) => ({ key: item.band, label: item.label, color: item.color }))} testId="whatif-load-legend" /></div>
          <div className="load-heatmap-wrap table-wrap" role="region" aria-label="Load by person and month, now and with the what-if starts" tabIndex={0}>
            <table className="load-heatmap whatif-load" data-testid="whatif-load-table">
              <caption className="sr-only">Allocated percentage of capacity, now and with the what-if starts</caption>
              <thead>
                <tr>
                  <th scope="col" className="load-corner">Person</th>
                  {compare.months.map((month) => <th key={month.ym} scope="col" className="load-month" data-today={today?.slice(0, 7) === month.ym ? 'true' : undefined} title={month.fiscalLabel}>{month.label}</th>)}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} data-testid={`whatif-load-row-${row.id}`}>
                    <th scope="row" className="load-person"><span className="load-person-name">{row.name}</span>{row.kind === 'placeholder' ? <span className="load-person-kind"> planned hire</span> : row.kind === 'project-manager' ? <span className="load-person-kind"> project manager</span> : null}</th>
                    {row.cells.map((cell, index) => (
                      <td key={cell.ym} className="load-td">
                        <span className="load-cell whatif-cell" data-band={cell.band} data-changed={cell.changed ? 'true' : undefined} data-over={cell.becomesOver ? 'becomes' : cell.endsOver ? 'ends' : undefined} data-testid={`whatif-cell-${row.id}-${cell.ym}`}>
                          <span aria-hidden="true">{cell.changed ? `${cell.before} → ${cell.after}` : cell.after}{cell.becomesOver ? <span className="whatif-over">now over</span> : cell.endsOver ? <span className="whatif-over">no longer over</span> : null}</span>
                          <span className="sr-only">{compareLabel(row.name, compare.months[index]?.label ?? cell.ym, cell)}</span>
                        </span>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" className="load-person">People over 110%{everyone ? '' : ' (everyone)'}</th>
                  {compare.over.map((month) => <td key={month.ym} className="load-over-count" data-testid={`whatif-over-${month.ym}`}>{month.before === month.after ? month.after : `${month.before} → ${month.after}`}</td>)}
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
