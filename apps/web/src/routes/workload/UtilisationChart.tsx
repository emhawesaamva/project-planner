// P7: the utilisation chart (UI 4.5.1, UI-473): one bar per month = the team's days of work (`team[]`), the tooltip lists the
// month's work by project, a click or Enter selects the month and highlights its heatmap column, and ←/→ move between months.
// Custom SVG (canon C12), with the "Show as table" twin of UI-052. Colours come from classes and custom properties (UI-916).
import { Fragment, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Button } from '../../components/index.ts';
import { isShortcut } from '../../components/shortcuts.ts';
import { useFloating } from '../../components/useFloating.ts';
import { availableText, chartTicks, chartTop, fmtDays, inUnit, tooltipHeadline } from './load.ts';
import type { BarSummary, UnitContext } from './load.ts';

const W = 720;
const H = 280;
const PAD = { top: 22, right: 16, bottom: 36, left: 52 };
const RADIUS = 4;

interface Props {
  /** The work and the capacity in days, whatever the unit. */
  bars: BarSummary[];
  caption: string;
  /** Owner 2026-12-30: the axis, the labels and the tooltip are in this unit. */
  units: UnitContext;
  selected: string | null;
  onSelect: (ym: string | null) => void;
}

/** A bar with rounded top corners as a path (the chart has no other rounded shape). */
function barPath(x: number, y: number, width: number, height: number): string {
  const r = Math.min(RADIUS, width / 2, height);
  if (height <= 0) return '';
  return `M${x},${y + height} V${y + r} Q${x},${y} ${x + r},${y} H${x + width - r} Q${x + width},${y} ${x + width},${y + r} V${y + height} Z`;
}

export function UtilisationChart({ bars, caption, units, selected, onSelect }: Props) {
  const [asTable, setAsTable] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  const [focusIndex, setFocusIndex] = useState(0);
  const top = chartTop(Math.max(0, ...bars.map((bar) => inUnit(Math.max(bar.work, bar.available), units)))); // owner 2026-12-22: the capacity line must fit too
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const slot = bars.length > 0 ? plotW / bars.length : plotW;
  const y = (value: number) => PAD.top + plotH - (value / top) * plotH;
  const yOf = (days: number) => y(inUnit(days, units));
  const labelEvery = bars.length > 18 ? 3 : 1;
  const tip = bars.find((bar) => bar.ym === shown);
  const tipIndex = tip ? bars.indexOf(tip) : -1;
  // OWN-D83: at the top of the plot, beside the middle of the bar, on the side with more room
  const plotRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  useFloating(tip !== undefined, tipRef, () => {
    const plot = plotRef.current?.getBoundingClientRect();
    if (!plot) return null;
    const middle = plot.left + ((PAD.left + slot * tipIndex + slot / 2) / W) * plot.width;
    return { left: middle + 8, right: middle - 8, top: plot.top, bottom: plot.top };
  }, { align: tipIndex <= bars.length / 2 ? 'start' : 'end', gap: 0 });
  const ticks = chartTicks(top); // owner 2026-12-23: round numbers

  const onKeyDown = (event: KeyboardEvent<SVGGElement>, index: number, ym: string) => {
    if (isShortcut('loadChart.move', event)) {
      event.preventDefault();
      const next = Math.max(0, Math.min(bars.length - 1, index + (event.key === 'ArrowRight' ? 1 : -1)));
      setFocusIndex(next);
      event.currentTarget.parentElement?.querySelector<SVGGElement>(`[data-index="${next}"]`)?.focus();
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onSelect(selected === ym ? null : ym);
    } else if (event.key === 'Escape' && shown) {
      setShown(null);
    }
  };

  return (
    <figure className="chart load-chart" data-testid="load-chart" data-shortcuts="loadChart">
      <figcaption data-testid="load-chart-caption">{caption}</figcaption>
      {asTable ? (
        <table className="table" data-testid="load-chart-table">
          <caption className="sr-only">{caption}</caption>
          <thead><tr><th scope="col">Month</th><th scope="col" className="num">{units.units === 'hours' ? 'Hours' : 'Days'} of work</th><th scope="col" className="num">{units.units === 'hours' ? 'Hours' : 'Days'} of capacity</th></tr></thead>
          <tbody>
            {bars.map((bar) => <tr key={bar.ym}><th scope="row">{bar.label}</th><td className="num">{fmtDays(inUnit(bar.work, units))}</td><td className="num">{fmtDays(inUnit(bar.available, units))}</td></tr>)}
          </tbody>
        </table>
      ) : (
        <div ref={plotRef} className="load-chart-plot">
          <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`${caption}, ${units.units} of work per month. Left and right arrows move between months; Enter selects a month.`}>
            {ticks.map((tick) => (
              <g key={tick}>
                <line className="chart-grid" x1={PAD.left} x2={W - PAD.right} y1={y(tick)} y2={y(tick)} />
                <text className="chart-label" x={PAD.left - 6} y={y(tick) + 4} textAnchor="end">{fmtDays(tick)}</text>
              </g>
            ))}
            <text className="chart-label" x={12} y={PAD.top + plotH / 2} textAnchor="middle" transform={`rotate(-90 12 ${PAD.top + plotH / 2})`}>{units.units} of work</text>
            <line className="chart-axis" x1={PAD.left} x2={PAD.left} y1={PAD.top} y2={PAD.top + plotH} />
            {bars.map((bar, index) => {
              const barW = Math.max(6, slot * 0.62);
              const x = PAD.left + slot * index + (slot - barW) / 2;
              const height = PAD.top + plotH - yOf(bar.work);
              const isSelected = selected === bar.ym;
              return (
                <Fragment key={bar.ym}>
                <g
                  className="load-bar"
                  role="button"
                  tabIndex={index === focusIndex ? 0 : -1}
                  data-index={index}
                  data-testid={`load-bar-${bar.ym}`}
                  data-value={bar.work}
                  aria-pressed={isSelected}
                  aria-label={`${tooltipHeadline(bar, units)}. ${isSelected ? 'Selected' : 'Select to highlight the column'}`}
                  aria-describedby={shown === bar.ym ? 'load-chart-tooltip' : undefined}
                  onMouseEnter={() => setShown(bar.ym)}
                  onMouseLeave={() => setShown((current) => (current === bar.ym ? null : current))}
                  onFocus={() => { setShown(bar.ym); setFocusIndex(index); }}
                  onBlur={() => setShown((current) => (current === bar.ym ? null : current))}
                  onClick={() => { setFocusIndex(index); onSelect(isSelected ? null : bar.ym); }}
                  onKeyDown={(event) => onKeyDown(event, index, bar.ym)}
                >
                  <rect className="load-bar-hit" x={PAD.left + slot * index} y={PAD.top} width={slot} height={plotH} />
                  <path className={isSelected ? 'chart-bar load-bar-selected' : 'chart-bar'} d={barPath(x, yOf(bar.work), barW, height)} />
                  {/* owner 2026-12-22: the days of capacity the month holds, a light blue line across the bar's width */}
                  <line className="load-capacity-line" data-testid={`load-capacity-${bar.ym}`} data-value={bar.available} x1={x} x2={x + barW} y1={yOf(bar.available)} y2={yOf(bar.available)} />
                </g>
                <g aria-hidden="true">
                  {bars.length <= 18 ? <text className="chart-label" x={x + barW / 2} y={yOf(bar.work) - 4} textAnchor="middle">{Math.round(inUnit(bar.work, units))}</text> : null}
                  {index % labelEvery === 0 ? <text className="chart-label" x={x + barW / 2} y={H - PAD.bottom + 16} textAnchor="middle">{bar.label}</text> : null}
                </g>
                </Fragment>
              );
            })}
          </svg>
          {tip ? (
            <div ref={tipRef} popover="manual" id="load-chart-tooltip" role="tooltip" className="floating load-tip" data-testid="load-chart-tooltip" data-left={tipIndex <= bars.length / 2 ? 'right' : 'left'}>
              <strong>{tooltipHeadline(tip, units)}</strong>
              {tip.contributions.length > 0 ? (
                <ul>
                  {tip.contributions.map((c) => <li key={c.key} data-testid={`load-chart-tooltip-item-${tip.ym}-${c.key}`}>{c.name} — {availableText(c.days, units)}</li>)}
                </ul>
              ) : <p>No work this month</p>}
            </div>
          ) : null}
        </div>
      )}
      <Button size="sm" variant="ghost" aria-pressed={asTable} testId="load-chart-button-table" onClick={() => setAsTable((value) => !value)}>
        {asTable ? 'Show as chart' : 'Show as table'}
      </Button>
    </figure>
  );
}
