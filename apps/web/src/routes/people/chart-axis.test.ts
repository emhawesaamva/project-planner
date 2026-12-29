// R1BF-2 [unit] UI-804 / UI 4.5.1: the Load chart's y axis and bar labels show days with at most 2 decimals (no 144.895).
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { UtilisationChart } from './UtilisationChart.tsx';
import { fmtDays } from './load.ts';
import type { BarSummary } from './load.ts';

const bar = (ym: string, work: number): BarSummary => ({ ym, label: ym, work, available: 160.123456, contributions: [] });

describe('Load chart number format', () => {
  it('fmtDays keeps at most 2 decimals, trimmed', () => {
    expect([144.895, 149.912, 11.25, 2, 0.5, 98.9, 0].map(fmtDays)).toEqual(['144.9', '149.91', '11.25', '2', '0.5', '98.9', '0']);
  });
  it('every chart label (axis ticks, bar values, table twin) has at most 2 decimals', () => {
    for (const bars of [[bar('2027-01', 144.895), bar('2027-02', 149.912)], [bar('2027-01', 2.2222), bar('2027-02', 0.3333)]]) {
      const html = renderToStaticMarkup(createElement(UtilisationChart, { bars, selected: null, onSelect: () => undefined }));
      const labels = [...html.matchAll(/class="chart-label"[^>]*>([^<]*)</g)].map((m) => m[1] ?? '');
      expect(labels.length).toBeGreaterThanOrEqual(5);
      expect(labels.join(' ')).not.toMatch(/\d\.\d{3,}/);
      expect(html.replace(/<(svg|path|line|rect|g|text)\b[^>]*>/g, '')).not.toMatch(/\d\.\d{3,}/);
    }
  });
});
