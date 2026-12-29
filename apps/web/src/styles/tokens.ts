// UI-919: the goal palette. `defaultGoalColor` is owned by `packages/schema` (dependency-free subpath, browser-safe) and
// re-exported here. This file and `tokens.css` are the only places a colour literal may appear (UI-020).
import { defaultGoalColor } from '@pp/schema/goal-colour';

export { defaultGoalColor };

/**
 * UI-032: a goal's bar colour by its order (`sortOrder` rank); goals from the eighth on use `nogoal` plus a pattern. OWN-D168: `--pp-s1` to `--pp-s7` are the
 * colours chosen for the first seven goals (`goalColourCss`); before the goals are read they are the palette.
 */
export function goalSeries(index: number | null): { colorVar: string; inkVar: string; pattern: boolean } {
  if (index === null || index < 0 || index > 6) return { colorVar: 'var(--pp-nogoal)', inkVar: 'var(--pp-nogoal-ink)', pattern: index !== null && index > 6 };
  return { colorVar: `var(--pp-s${index + 1})`, inkVar: `var(--pp-s${index + 1}-ink)`, pattern: false };
}

/** OWN-D111 (UI-919): the seven palette colours in order with the word each is read by, so a colour is never the only cue. */
export const GOAL_PALETTE: readonly { color: string; name: string }[] = ['Blue', 'Orange', 'Green', 'Yellow', 'Pink', 'Dark green', 'Purple'].map((name, index) => ({ color: defaultGoalColor(index), name }));

/** `--pp-surface` of tokens.css (a unit test keeps them equal): what a goal colour is drawn on. */
export const SURFACE = '#fcfcfb';

/** A stored colour is used only when it is a plain hex value: it becomes a CSS value. */
export const isHex = (value: string | null | undefined): value is string => typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);

const luminance = (hex: string): number => {
  const part = (at: number): number => { const c = Number.parseInt(hex.slice(at, at + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * part(1) + 0.7152 * part(3) + 0.0722 * part(5);
};
/** The WCAG contrast ratio of two `#rrggbb` colours. */
export function contrast(one: string, other: string): number {
  const [a, b] = [luminance(one), luminance(other)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
/** The WCAG contrast ratio of a `#rrggbb` colour with the page surface. */
export const contrastWithSurface = (hex: string): number => contrast(hex, SURFACE);

const [LIGHT_INK, DARK_INK] = ['#ffffff', '#0b0b0b'];
/** `--pp-s1-ink` to `--pp-s7-ink` of tokens.css (a unit test keeps them equal): the declared pairs of UI-021. */
const PALETTE_INKS = [LIGHT_INK, DARK_INK, DARK_INK, DARK_INK, DARK_INK, LIGHT_INK, LIGHT_INK];
/** UI-021: what is drawn on a goal colour: the declared ink of a palette colour; on a custom one, white or near-black, whichever is seen better (at least 4.4:1 on any colour). */
export function goalInk(color: string): string {
  const palette = GOAL_PALETTE.findIndex((entry) => entry.color === color.toLowerCase());
  return PALETTE_INKS[palette] ?? (contrast(color, LIGHT_INK) >= contrast(color, DARK_INK) ? LIGHT_INK : DARK_INK);
}

/** OWN-D168 (UI-032): the rule that gives `--pp-s1` to `--pp-s7` the colours chosen for the first seven goals by `sortOrder`, so that every screen draws a goal alike. */
export function goalColourCss(goals: readonly { color: string | null; sortOrder: number }[]): string {
  const values = [...goals].sort((a, b) => a.sortOrder - b.sortOrder).slice(0, 7).flatMap(({ color }, index) => (isHex(color) ? [`--pp-s${index + 1}: ${color}; --pp-s${index + 1}-ink: ${goalInk(color)};`] : []));
  return values.length === 0 ? '' : `:root[data-theme] { ${values.join(' ')} }`;
}

let sheet: CSSStyleSheet | null = null;
/** Puts the rule in a style sheet made by script, as `useFloating` does: no element carries a `style` attribute for it (SEC-340). */
export function applyGoalColours(goals: Parameters<typeof goalColourCss>[0]): void {
  if (sheet === null) {
    sheet = new CSSStyleSheet();
    document.adoptedStyleSheets.push(sheet);
  }
  sheet.replaceSync(goalColourCss(goals));
}
