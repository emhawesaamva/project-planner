// R3-UNDO (UI-130, UI-131, P01-AC-39): the one registry of keyboard shortcuts. Every handler asks it whether a key is its own (`isShortcut`, or
// `shortcutFor` for the ones that work everywhere) and the `?` map is drawn from it, so the map cannot say what the app does not do. Pure.
// Not here: the browser's own keys (Tab, Enter and Space on a button or a link).

/** UI-131, innermost first. `list` has no shortcut yet. */
export const LEVELS = ['move', 'overlay', 'screen', 'list', 'global'] as const;
export type Level = (typeof LEVELS)[number];

export const SCOPES = {
  global: { level: 'global', title: 'Everywhere' },
  move: { level: 'move', title: 'Roadmap, while a project bar is being moved' },
  editor: { level: 'overlay', title: 'While a value is edited in place' },
  menu: { level: 'overlay', title: 'In an open menu' },
  roadmap: { level: 'screen', title: 'Roadmap, with the keyboard in the chart' },
  load: { level: 'screen', title: 'People, in the table of load' },
  loadChart: { level: 'screen', title: 'People, in the chart' },
  dependencies: { level: 'screen', title: 'Dependencies, on a line' },
} as const satisfies Record<string, { level: Level; title: string }>;
export type ScopeId = keyof typeof SCOPES;

/** `mod` is Ctrl, or ⌘ on a Mac; either is taken anywhere. `ctrl` is Ctrl alone. */
export interface KeySpec { key: string; mod?: true; ctrl?: true; shift?: true; alt?: true }
export interface Shortcut {
  id: string;
  scope: ScopeId;
  keys: readonly KeySpec[];
  help: string;
  /** Only for the owner and a planner: the map leaves it out for everybody else. */
  writes?: true;
}

const define = <const T extends readonly Shortcut[]>(list: T): T => list;
export const SHORTCUTS = define([
  { id: 'undo.last', scope: 'global', keys: [{ key: 'z', mod: true }], help: 'Undo your last change on screen (in a text field: undo the typing)', writes: true },
  { id: 'redo.last', scope: 'global', keys: [{ key: 'z', mod: true, shift: true }, { key: 'y', ctrl: true }], help: 'Redo the change you have just undone', writes: true },
  { id: 'shortcuts.show', scope: 'global', keys: [{ key: '?' }], help: 'Show this list' },
  { id: 'search.focus', scope: 'global', keys: [{ key: '/' }], help: 'Go to the search box' },
  { id: 'quickAdd.open', scope: 'global', keys: [{ key: 'n' }], help: 'Add a project, a milestone or a task', writes: true },
  { id: 'edit.save', scope: 'editor', keys: [{ key: 'Enter' }], help: 'Save a value of one line', writes: true },
  { id: 'edit.saveLong', scope: 'editor', keys: [{ key: 'Enter', mod: true }], help: 'Save a text of several lines', writes: true },
  { id: 'edit.cancel', scope: 'editor', keys: [{ key: 'Escape' }], help: 'Cancel; a changed text asks first', writes: true },
  { id: 'edit.fix', scope: 'editor', keys: [{ key: 'ArrowDown', alt: true }], help: 'Take the suggested working day', writes: true },
  { id: 'menu.next', scope: 'menu', keys: [{ key: 'ArrowDown' }], help: 'Next item' },
  { id: 'menu.previous', scope: 'menu', keys: [{ key: 'ArrowUp' }], help: 'Previous item' },
  { id: 'menu.close', scope: 'menu', keys: [{ key: 'Escape' }], help: 'Close the menu' },
  { id: 'roadmap.zoomIn', scope: 'roadmap', keys: [{ key: '+' }, { key: '=' }], help: 'Zoom in' },
  { id: 'roadmap.zoomOut', scope: 'roadmap', keys: [{ key: '-' }], help: 'Zoom out' },
  { id: 'roadmap.openProject', scope: 'roadmap', keys: [{ key: 'Enter', mod: true }], help: 'On a project name: open the project page' },
  { id: 'roadmap.markMenu', scope: 'roadmap', keys: [{ key: 'Enter' }], help: 'On a milestone or a deadline: open its menu' },
  { id: 'roadmap.rows', scope: 'roadmap', keys: [{ key: 'ArrowUp' }, { key: 'ArrowDown' }], help: 'In a row: go to the project above or below' },
  { id: 'roadmap.marks', scope: 'roadmap', keys: [{ key: 'ArrowLeft' }, { key: 'ArrowRight' }], help: 'In a row: go between its name, its bar and its milestones and deadlines' },
  { id: 'roadmap.move', scope: 'roadmap', keys: [{ key: 'm' }], help: 'On a project bar: move its start date with the keyboard', writes: true },
  { id: 'move.day', scope: 'move', keys: [{ key: 'ArrowLeft' }, { key: 'ArrowRight' }], help: 'One working day earlier or later', writes: true },
  { id: 'move.week', scope: 'move', keys: [{ key: 'ArrowLeft', shift: true }, { key: 'ArrowRight', shift: true }], help: 'Five working days earlier or later', writes: true },
  { id: 'move.review', scope: 'move', keys: [{ key: 'Enter' }], help: 'See what the move changes, then Move or Cancel', writes: true },
  { id: 'move.cancel', scope: 'move', keys: [{ key: 'Escape' }], help: 'Put the bar back (also while it is dragged)', writes: true },
  { id: 'load.move', scope: 'load', keys: [{ key: 'ArrowLeft' }, { key: 'ArrowRight' }, { key: 'ArrowUp' }, { key: 'ArrowDown' }], help: 'Go to the next month or person' },
  { id: 'load.rowEnds', scope: 'load', keys: [{ key: 'Home' }, { key: 'End' }], help: 'First or last month' },
  { id: 'load.gridEnds', scope: 'load', keys: [{ key: 'Home', mod: true }, { key: 'End', mod: true }], help: 'First or last cell of the table' },
  { id: 'loadChart.move', scope: 'loadChart', keys: [{ key: 'ArrowLeft' }, { key: 'ArrowRight' }], help: 'Previous or next month' },
  { id: 'dependencies.resolve', scope: 'dependencies', keys: [{ key: 'v' }], help: 'Resolve the line', writes: true },
  { id: 'dependencies.move', scope: 'dependencies', keys: [{ key: 'ArrowUp' }, { key: 'ArrowDown' }], help: 'Previous or next line' },
  { id: 'dependencies.ends', scope: 'dependencies', keys: [{ key: 'Home' }, { key: 'End' }], help: 'First or last line' },
  { id: 'dependencies.collapse', scope: 'dependencies', keys: [{ key: 'Escape' }], help: 'Close the open line' },
]);
export type ShortcutId = (typeof SHORTCUTS)[number]['id'];

export interface KeyPress { key: string; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean }

const LETTER = /^[a-z]$/;
/** Shift counts for a letter and a named key; a sign such as `?` or `+` needs it on some keyboards and not on others. */
export function matchesKey(spec: KeySpec, event: KeyPress): boolean {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (key !== spec.key || (event.altKey ?? false) !== (spec.alt ?? false)) return false;
  const [ctrl, meta] = [event.ctrlKey ?? false, event.metaKey ?? false];
  if (spec.ctrl ? !ctrl || meta : spec.mod ? ctrl === meta : ctrl || meta) return false;
  return (spec.key.length === 1 && !LETTER.test(spec.key)) || (event.shiftKey ?? false) === (spec.shift ?? false);
}

const byId = new Map<string, Shortcut>(SHORTCUTS.map((shortcut) => [shortcut.id, shortcut]));
export const isShortcut = (id: ShortcutId, event: KeyPress): boolean => byId.get(id)?.keys.some((spec) => matchesKey(spec, event)) ?? false;

/** `(scope, key)` as one text: two shortcuts of a scope never share one. */
export const keyId = (scope: ScopeId, spec: KeySpec): string => `${scope} ${spec.ctrl ? 'Ctrl+' : ''}${spec.mod ? 'Mod+' : ''}${spec.alt ? 'Alt+' : ''}${spec.shift ? 'Shift+' : ''}${spec.key}`;

/** UI-131: the shortcut a key means when several scopes are active at once: the innermost level that knows the key wins. */
export function shortcutFor(event: KeyPress, active: readonly ScopeId[], list: readonly Shortcut[] = SHORTCUTS): Shortcut | null {
  const rank = (scope: ScopeId): number => LEVELS.indexOf(SCOPES[scope].level);
  for (const scope of [...active].sort((a, b) => rank(a) - rank(b))) {
    const found = list.find((shortcut) => shortcut.scope === scope && shortcut.keys.some((spec) => matchesKey(spec, event)));
    if (found) return found;
  }
  return null;
}

// ---- how a key is written and read out ----
const NAMES: Readonly<Record<string, { shown: string; spoken: string }>> = {
  ArrowUp: { shown: '↑', spoken: 'Up arrow' }, ArrowDown: { shown: '↓', spoken: 'Down arrow' }, ArrowLeft: { shown: '←', spoken: 'Left arrow' }, ArrowRight: { shown: '→', spoken: 'Right arrow' },
  Escape: { shown: 'Esc', spoken: 'Escape' }, '?': { shown: '?', spoken: 'Question mark' }, '/': { shown: '/', spoken: 'Slash' }, '+': { shown: '+', spoken: 'Plus' }, '=': { shown: '=', spoken: 'Equals' }, '-': { shown: '-', spoken: 'Minus' },
};
export function keyWords(spec: KeySpec, mac: boolean): { shown: string; spoken: string } {
  const name = NAMES[spec.key] ?? { shown: spec.key.length === 1 ? spec.key.toUpperCase() : spec.key, spoken: spec.key.length === 1 ? spec.key.toUpperCase() : spec.key };
  const parts: { shown: string; spoken: string }[] = [];
  if (spec.ctrl || (spec.mod && !mac)) parts.push({ shown: 'Ctrl', spoken: 'Control' });
  if (spec.alt) parts.push(mac ? { shown: '⌥', spoken: 'Option' } : { shown: 'Alt', spoken: 'Alt' });
  if (spec.shift) parts.push(mac ? { shown: '⇧', spoken: 'Shift' } : { shown: 'Shift', spoken: 'Shift' });
  if (spec.mod && mac) parts.push({ shown: '⌘', spoken: 'Command' });
  const joined = [...parts, name];
  return { shown: joined.map((part) => part.shown).join(mac && !spec.ctrl ? '' : '+'), spoken: joined.map((part) => part.spoken).join(' ') };
}
export interface MapGroup { scope: ScopeId; title: string; shortcuts: Shortcut[] }
/** What the `?` map lists, in the registry's order; a reader who may not write is not shown what only a writer can do. */
export function mapGroups(writer: boolean, list: readonly Shortcut[] = SHORTCUTS): MapGroup[] {
  const scopes = [...new Set(list.map((shortcut) => shortcut.scope))];
  return scopes.map((scope) => ({ scope, title: SCOPES[scope].title, shortcuts: list.filter((shortcut) => shortcut.scope === scope && (writer || !shortcut.writes)) })).filter((group) => group.shortcuts.length > 0);
}
