// P01-AC-28 [unit] design tokens in one file, every declared text/background pair at least 4.5:1 (3:1 for large text and
// non-text), the type scale and no web font, the five state components, the enum label catalogue (UI-020..027, UI-041,
// UI-802), plus UI-919 (the goal palette) and UI-021's per-goal glyph pairs.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { GOAL_PALETTE, defaultGoalColor, goalColourCss, goalInk, goalSeries } from './tokens.ts';
import { LABELS } from '../components/labels.ts';
import { EmptyState, ErrorState, FilteredEmptyState, LoadingState, NotFoundState } from '../components/states.tsx';

const SRC = new URL('..', import.meta.url).pathname;
const tokensCss = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');

function tokens(): Map<string, string> {
  const map = new Map<string, string>();
  for (const match of tokensCss.matchAll(/--pp-([a-z0-9-]+):\s*([^;]+);/g)) {
    if (!map.has(match[1] ?? '')) map.set(match[1] ?? '', (match[2] ?? '').trim()); // the first block is the light theme
  }
  return map;
}

function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}
function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi as number) + 0.05) / ((lo as number) + 0.05);
}

const WHITE = '#ffffff';
// The contrast matrix: every pairing a component uses. `text` pairs need 4.5:1, `graphic` pairs (focus ring, glyphs, bar
// edges, target lines) need 3:1 (WCAG 1.4.3, 1.4.11). A failing value is adjusted in tokens.css, never the threshold.
const TEXT_PAIRS: [string, string, string][] = [
  ['ink', 'bg', 'body text'], ['ink', 'surface', 'cards, table body'], ['ink', 'surface-2', 'table header, chips'], ['ink', 'surface-3', 'hover on neutral buttons'],
  ['ink', 'stripe', 'striped rows'], ['ink-2', 'bg', 'secondary text'], ['ink-2', 'surface', 'hints'], ['ink-2', 'surface-2', 'hints on chips'], ['ink-2', 'stripe', 'hints in stripes'],
  ['muted', 'bg', 'tertiary text'], ['muted', 'surface', 'tertiary text on cards'], ['muted', 'surface-2', 'tertiary on headers'], ['muted', 'stripe', 'tertiary in stripes'],
  ['accent', 'bg', 'links'], ['accent', 'surface', 'links on cards'], ['accent', 'surface-2', 'links on headers'], ['accent-ink', 'accent', 'primary button'],
  ['critical', 'bg', 'late and error text'], ['critical', 'surface', 'error text on cards'],
  ['ink', 'warning', 'caution state'], ['ink', 'serious', 'serious state'], ['ink', 'quote-bg', 'Markdown blockquote'], ['ink', 'nogoal', 'no-goal bar label'],
];
const TEXT_PAIRS_WITH_WHITE: [string, string, string][] = [
  [WHITE, 'q600', 'primary button hover'],
];
/** OWN-D72: the bands of the load table in order; each has its own fill and text token. */
const HEAT_BANDS = ['none', 'light', 'under', 'full', 'heavy', 'over', 'critical'] as const;
const HEAT_PAIRS = HEAT_BANDS.map((band): [string, string, string] => [`heat-${band}-ink`, `heat-${band}`, `heat band ${band}`]);
const GRAPHIC_PAIRS: [string, string, string][] = [
  ['focus', 'bg', 'focus ring'], ['focus', 'surface', 'focus ring on cards'], ['focus', 'surface-2', 'focus ring on headers'], ['focus', 'surface-3', 'focus ring on hover'],
  ['good', 'surface', 'positive mark'], ['critical', 'surface', 'late mark and deadline line'], ['band-line', 'surface', 'chart target line'], ['q500', 'surface', 'chart bars'],
  ['ink-2', 'surface', 'chart bar edge and axis text'], ['done', 'surface', 'done mark'],
];
// UI-021: the glyph on a goal colour is a declared pair (`--pp-sN-ink`); it is a graphic, so 3:1.
const GOAL_INK_PAIRS: [string, string, string][] = [...Array.from({ length: 7 }, (_, i): [string, string, string] => [`s${i + 1}-ink`, `s${i + 1}`, `goal ${i + 1} glyph`]), ['nogoal-ink', 'nogoal', 'no-goal glyph']];

describe('design tokens', () => {
  const map = tokens();
  const value = (name: string): string => {
    const found = name.startsWith('#') ? name : (map.get(name) ?? '');
    const alias = /^var\(--pp-([a-z0-9-]+)\)$/.exec(found)?.[1];
    return alias === undefined ? found : value(alias);
  };

  it('P01-AC-28 [unit] tokens live in one file: every pair of the contrast matrix meets 4.5:1 (3:1 for large text and non-text), the type scale has no web font, the five state components render, and the enum labels come from LABELS', () => {
    // UI-020: custom properties under :root[data-theme="light"] only (dark is R4-DARK)
    expect(tokensCss).toContain(":root[data-theme='light']");
    expect(tokensCss).not.toContain('data-theme="dark"');
    for (const name of ['bg', 'surface', 'surface-2', 'surface-3', 'ink', 'ink-2', 'muted', 'grid', 'axis', 'border', 'nogoal', 'stripe', 'accent', 'accent-ink', 's1', 's7', 'good', 'warning', 'serious', 'critical', 'q100', 'q700', 'g200', 'band', 'band-line', 'freeze', 'quote-bg', 'quote-border', 'shadow', ...HEAT_BANDS.flatMap((band) => [`heat-${band}`, `heat-${band}-ink`]), 'focus', 'done', 'late', 'ghost', 'drop', 'weekend', 'holiday', 'unsaved']) {
      expect(map.has(name), `token ${name}`).toBe(true);
    }

    const failures: string[] = [];
    const check = (pairs: [string, string, string][], minimum: number) => {
      for (const [fg, bg, use] of pairs) {
        const r = ratio(value(fg), value(bg));
        if (r < minimum) failures.push(`${fg} on ${bg} (${use}): ${r.toFixed(2)} < ${minimum}`);
      }
    };
    check([...TEXT_PAIRS, ...TEXT_PAIRS_WITH_WHITE, ...HEAT_PAIRS], 4.5);
    check([...GRAPHIC_PAIRS, ...GOAL_INK_PAIRS], 3);
    expect(failures).toEqual([]);

    // UI-024, UI-025: system fonts only, the scale in rem, no @font-face and no url()
    expect(map.get('font')).toBe("system-ui, -apple-system, 'Segoe UI', sans-serif");
    expect(map.get('font-mono')).toBe("ui-monospace, 'SF Mono', Menlo, Consolas, monospace");
    expect(['xs', 'sm', 'base', 'md', 'lg', 'xl', 'kpi'].map((step) => map.get(`fs-${step}`))).toEqual(['0.78rem', '0.9rem', '1rem', '1.06rem', '1.16rem', '1.28rem', '1.72rem']);
    expect(map.get('lh-body')).toBe('1.5');
    const css = [tokensCss, readFileSync(new URL('./base.css', import.meta.url), 'utf8')].join('\n');
    expect(css).not.toMatch(/@font-face|url\(|@import|https?:\/\//);
    // UI-026, UI-027: spacing, radius and the density metrics
    expect(['1', '2', '3', '4', '5', '6', '8'].map((step) => map.get(`space-${step}`))).toEqual(['4px', '8px', '12px', '16px', '24px', '32px', '48px']);
    expect([map.get('radius-sm'), map.get('radius-md'), map.get('radius-lg'), map.get('radius-pill')]).toEqual(['4px', '8px', '12px', '999px']);
    expect([map.get('row-h'), map.get('cell-py'), map.get('cell-px')]).toEqual(['40px', '8px', '12px']);
    expect(tokensCss).toMatch(/\[data-density='compact'\][^}]*--pp-row-h:\s*30px[^}]*--pp-cell-py:\s*4px[^}]*--pp-cell-px:\s*8px/s);

    // UI-041: the five state components, with their test ids
    const html = renderToStaticMarkup(
      createElement(MemoryRouter, null,
        createElement(LoadingState, { area: 'roadmap' }),
        createElement(EmptyState, { area: 'goals', title: 'No goals yet.' }),
        createElement(FilteredEmptyState, { area: 'projects', chips: [{ key: 'q', label: 'Text: x' }], onClear: () => undefined }),
        createElement(ErrorState, { area: 'load', error: new Error('x'), onRetry: () => undefined }),
        createElement(NotFoundState, { area: 'settings' })),
    );
    for (const id of ['state-loading-roadmap', 'state-empty-goals', 'state-filtered-empty-projects', 'state-error-load', 'state-restricted-settings']) expect(html).toContain(`data-testid="${id}"`);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('Nothing matches these filters.');
    expect(html).toContain('Retry');
    expect(html).toContain('This doesn&#x27;t exist, or you don&#x27;t have access to it.');
    expect(html).not.toContain('Create'); // UI-041: no create button in Release 1

    // UI-802: the labels the UI prints are the LABELS map of packages/schema (Part 3 section 1.10 is diffed against it in the schema tests)
    const rows: [keyof typeof LABELS, string, string][] = [
      ['lifecycle', 'proposed', 'Proposed'], ['lifecycle', 'cancelled', 'Cancelled'], ['health', 'on-track', 'On track'], ['health', 'at-risk', 'At risk'], ['health', 'off-track', 'Off track'],
      ['milestone.status', 'upcoming', 'Upcoming'], ['milestone.status', 'done', 'Done'], ['task.status', 'not-started', 'Not started'], ['task.status', 'in-progress', 'In progress'],
      ['dependency.status', 'open', 'Open'], ['dependency.status', 'conflict', 'Conflict to resolve'], ['dependency.status', 'superseded', 'Superseded'],
      ['milestone.deadlineType', 'hard', 'Hard'], ['milestone.deadlineType', 'soft', 'Soft'], ['person.kind', 'team', 'Team member'], ['person.kind', 'placeholder', 'Planned hire'], ['person.kind', 'project-manager', 'Project manager'],
      ['event.kind', 'freeze', 'Change freeze'], ['event.scope', 'projects', 'Selected projects'], ['visibility', 'restricted', 'Restricted'], ['milestone.kind', 'deadline', 'Deadline'],
      ['settings.unitDisplay', 'hours', 'Hours'], ['project.type', 'event', 'Event'], ['user.role', 'planner', 'Planner'], ['size', 'XL', 'XL'],
    ];
    for (const [key, enumValue, expected] of rows) {
      const entry = (LABELS[key] as Record<string, { ui: string }>)[enumValue];
      expect(entry?.ui, `${key} ${enumValue}`).toBe(expected);
    }
  });

  it('OWN-D72 [unit] the seven fills of the load table are the decided colours, and neighbouring bands differ clearly (CIE76 distance at least 10)', () => {
    expect(HEAT_BANDS.map((band) => value(`heat-${band}`))).toEqual(['#fcfcfb', '#deded9', '#9ec5f4', '#9dd0a7', '#fbe9a0', '#f7b27a', '#c43434']);
    const lab = (hex: string): [number, number, number] => {
      const n = Number.parseInt(hex.slice(1), 16);
      const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as [number, number, number];
      const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
      const [x, y, z] = [f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047), f(0.2126 * r + 0.7152 * g + 0.0722 * b), f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883)];
      return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
    };
    HEAT_BANDS.slice(1).forEach((band, i) => {
      const [a, b] = [lab(value(`heat-${HEAT_BANDS[i]}`)), lab(value(`heat-${band}`))];
      expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), `${HEAT_BANDS[i]} and ${band}`).toBeGreaterThanOrEqual(10);
    });
  });

  it('UI-919 [unit] the goal palette: the seven legacy colours, cycling, RangeError, equal to the s1-s7 tokens; goal 8+ uses nogoal with a pattern (UI-032)', () => {
    expect(Array.from({ length: 7 }, (_, i) => defaultGoalColor(i))).toEqual(['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6']);
    expect(defaultGoalColor(7)).toBe(defaultGoalColor(0));
    expect(defaultGoalColor(9)).toBe('#1baf7a');
    expect(() => defaultGoalColor(-1)).toThrow(RangeError);
    expect(() => defaultGoalColor(1.5)).toThrow(RangeError);
    const map = tokens();
    for (let i = 0; i < 7; i += 1) expect(map.get(`s${i + 1}`)).toBe(defaultGoalColor(i));
    expect(goalSeries(0)).toEqual({ colorVar: 'var(--pp-s1)', inkVar: 'var(--pp-s1-ink)', pattern: false });
    expect(goalSeries(6).colorVar).toBe('var(--pp-s7)');
    expect(goalSeries(7)).toEqual({ colorVar: 'var(--pp-nogoal)', inkVar: 'var(--pp-nogoal-ink)', pattern: true });
    expect(goalSeries(null).pattern).toBe(false);
  });

  it('OWN-D168 [unit] the chosen colours of the first seven goals, by their order, are what s1 to s7 stand for, each with an ink of at least 3:1; a goal without one keeps the palette', () => {
    const [orange, green, custom] = [defaultGoalColor(1), defaultGoalColor(2), ['#', '12', '34', 'AB'].join('')];
    const css = goalColourCss([{ sortOrder: 3, color: null }, { sortOrder: 2, color: orange }, { sortOrder: 1, color: green.toUpperCase() }, { sortOrder: 4, color: custom }]);
    expect(css).toBe(`:root[data-theme] { --pp-s1: ${green.toUpperCase()}; --pp-s1-ink: ${value('s3-ink')}; --pp-s2: ${orange}; --pp-s2-ink: ${value('s2-ink')}; --pp-s4: ${custom}; --pp-s4-ink: ${WHITE}; }`);
    expect(goalColourCss([])).toBe('');
    expect(goalColourCss([{ sortOrder: 1, color: 'red; } body { display: none' }])).toBe(''); // only a plain hex value becomes CSS
    expect(goalColourCss(Array.from({ length: 9 }, (_, i) => ({ sortOrder: i, color: custom })))).not.toContain('--pp-s8'); // the eighth keeps `nogoal` with the pattern
    GOAL_PALETTE.forEach((entry, i) => expect(goalInk(entry.color), entry.name).toBe(value(`s${i + 1}-ink`)));
    for (const step of ['00', '33', '66', '77', '99', 'cc', 'ff']) for (const other of ['00', '80', 'ff']) {
      const colour = `#${step}${other}${step}`;
      expect(ratio(goalInk(colour), colour), colour).toBeGreaterThanOrEqual(4.4);
    }
  });
});

// UI-020, UI-916, UI-002, GR-13: structure checks over the sources of the web app.
function sourceFiles(dir: string, found: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== 'generated' && name !== 'node_modules') sourceFiles(path, found);
    } else if (/\.(ts|tsx|css)$/.test(name) && !/\.test\.ts$/.test(name)) found.push(path);
  }
  return found;
}

describe('web source rules', () => {
  const files = sourceFiles(SRC);
  const relative = (file: string) => file.slice(SRC.length);

  it('UI-020 [unit] no hex colour literal outside tokens.css and the palette helper tokens.ts', () => {
    const offenders: string[] = [];
    for (const file of files) {
      if (['styles/tokens.css', 'styles/tokens.ts'].includes(relative(file))) continue;
      readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (/#[0-9a-fA-F]{3,8}(?![\w-])/.test(line)) offenders.push(`${relative(file)}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it('UI-916 [unit] no inline <style>/<script>, no style attribute string, no eval, no remote URL or web font in the sources (GR-13)', () => {
    const offenders: string[] = [];
    for (const file of files) {
      // comments may name the banned things (they explain why they are absent); code and strings may not use them
      const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      if (/<style[\s>]|<script[\s>]|style="|style='|\beval\(|new Function\(|dangerouslySetInnerHTML|@font-face/.test(text)) offenders.push(relative(file));
      if (/https?:\/\/(?!www\.w3\.org)/.test(text.replace(/\s\/\/.*$/gm, ''))) offenders.push(`${relative(file)} (remote url)`);
    }
    expect(offenders).toEqual([]);
    expect(readFileSync(new URL('../../index.html', import.meta.url), 'utf8')).not.toMatch(/<style|<script(?![^>]*src=)|https?:\/\//);
  });
});
