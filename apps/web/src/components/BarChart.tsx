// A read-only chart primitive in custom SVG (canon C12: no chart library): vertical bars, an optional target line and a
// "Show as table" twin (UI-052: charts have a data-table twin). Geometry is set through attributes, colours through
// CSS classes and custom properties (UI-916: no inline style attribute strings).
import { useState } from 'react';
import { Button } from './Button.tsx';

export interface BarDatum { key: string; label: string; value: number }

export interface BarChartProps {
  data: BarDatum[];
  /** The accessible name and the table caption. */
  title: string;
  format?: (value: number) => string;
  /** A horizontal reference line (for example 100%). */
  target?: { value: number; label: string };
  testId?: string;
}

const W = 640;
const H = 260;
const PAD = { top: 16, right: 16, bottom: 44, left: 48 };

function niceMax(value: number): number {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 2.5, 5, 10]) if (step * magnitude >= value) return step * magnitude;
  return 10 * magnitude;
}

export function BarChart({ data, title, format = String, target, testId }: BarChartProps) {
  const [asTable, setAsTable] = useState(false);
  const top = niceMax(Math.max(target?.value ?? 0, ...data.map((d) => d.value)));
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const slot = data.length > 0 ? plotW / data.length : plotW;
  const y = (value: number) => PAD.top + plotH - (value / top) * plotH;
  const ticks = [0, top / 2, top];
  return (
    <figure className="chart" data-testid={testId}>
      <figcaption className="sr-only">{title}</figcaption>
      {asTable ? (
        <table className="table" data-testid={testId ? `${testId}-table` : undefined}>
          <caption className="sr-only">{title}</caption>
          <thead><tr><th scope="col">Item</th><th scope="col" className="num">Value</th></tr></thead>
          <tbody>
            {data.map((d) => <tr key={d.key}><th scope="row">{d.label}</th><td className="num">{format(d.value)}</td></tr>)}
          </tbody>
        </table>
      ) : (
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title}>
          {ticks.map((tick) => (
            <g key={tick}>
              <line className="chart-grid" x1={PAD.left} x2={W - PAD.right} y1={y(tick)} y2={y(tick)} />
              <text className="chart-label" x={PAD.left - 6} y={y(tick) + 4} textAnchor="end">{format(tick)}</text>
            </g>
          ))}
          <line className="chart-axis" x1={PAD.left} x2={PAD.left} y1={PAD.top} y2={PAD.top + plotH} />
          {data.map((d, i) => {
            const barW = Math.max(4, slot * 0.6);
            const x = PAD.left + slot * i + (slot - barW) / 2;
            return (
              <g key={d.key}>
                <rect className="chart-bar" x={x} y={y(d.value)} width={barW} height={Math.max(0, PAD.top + plotH - y(d.value))} data-value={d.value}>
                  <title>{`${d.label}: ${format(d.value)}`}</title>
                </rect>
                <text className="chart-label" x={x + barW / 2} y={H - PAD.bottom + 16} textAnchor="middle">{d.label}</text>
              </g>
            );
          })}
          {target ? (
            <g>
              <line className="chart-target" x1={PAD.left} x2={W - PAD.right} y1={y(target.value)} y2={y(target.value)} />
              <text className="chart-label" x={W - PAD.right} y={y(target.value) - 4} textAnchor="end">{target.label}</text>
            </g>
          ) : null}
        </svg>
      )}
      <Button size="sm" variant="ghost" aria-pressed={asTable} onClick={() => setAsTable((value) => !value)}>
        {asTable ? 'Show as chart' : 'Show as table'}
      </Button>
    </figure>
  );
}
