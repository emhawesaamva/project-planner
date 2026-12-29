// R3-UNDO (UI-130, UI-131): the shortcut registry. The map is drawn from it and the handlers ask it, so what is checked here holds for both.
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LEVELS, SCOPES, SHORTCUTS, isShortcut, keyId, keyWords, mapGroups, matchesKey, shortcutFor } from './shortcuts.ts';
import type { ScopeId, Shortcut } from './shortcuts.ts';

const src = new URL('..', import.meta.url).pathname;
const code = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((name) => /\.tsx?$/.test(name) && !name.includes('.test.') && !name.endsWith('components/shortcuts.ts')).map((name) => readFileSync(`${src}${name}`, 'utf8')).join('\n');

const duplicates = (list: readonly Shortcut[]): string[] => {
  const seen = list.flatMap((shortcut) => shortcut.keys.map((spec) => keyId(shortcut.scope, spec)));
  return seen.filter((id, index) => seen.indexOf(id) !== index);
};

describe('the shortcut registry', () => {
  it('P01-AC-39 [unit] no two shortcuts of a scope share a key, and the innermost scope wins: move mode, an open popover, dialog or drawer, the screen, lists and tables, everywhere (UI-130, UI-131)', () => {
    expect(duplicates(SHORTCUTS)).toEqual([]);
    expect(duplicates([...SHORTCUTS, { id: 'again', scope: 'global', keys: [{ key: '?' }], help: 'A second one' }])).toEqual(['global ?']); // the check finds one
    expect(LEVELS).toEqual(['move', 'overlay', 'screen', 'list', 'global']);
    expect([SCOPES.menu.level, SCOPES.editor.level, SCOPES.roadmap.level, SCOPES.dependencies.level, SCOPES.global.level]).toEqual(['overlay', 'overlay', 'screen', 'screen', 'global']);
    // Esc means the menu's while one is open over a line, the line's when none is; a key only the outermost knows is still its own
    const escape = { key: 'Escape' };
    expect(shortcutFor(escape, ['global', 'dependencies', 'menu'])?.id).toBe('menu.close');
    expect(shortcutFor(escape, ['global', 'dependencies'])?.id).toBe('dependencies.collapse');
    expect(shortcutFor({ key: '?', shiftKey: true }, ['menu', 'roadmap', 'global'])?.id).toBe('shortcuts.show');
    expect(shortcutFor(escape, [])).toBeNull();
    // one key in every scope: the order of the levels decides, whatever the order they are given in
    const everywhere = (Object.keys(SCOPES) as ScopeId[]).map((scope): Shortcut => ({ id: scope, scope, keys: [{ key: 'x' }], help: scope }));
    expect(shortcutFor({ key: 'x' }, ['global', 'load', 'editor'], everywhere)?.id).toBe('editor');
    expect(shortcutFor({ key: 'x' }, ['global', 'load'], everywhere)?.id).toBe('load');
  });

  it('OWN-D138 [unit] every shortcut has an id, words, and a handler that asks the registry for it', () => {
    expect(new Set(SHORTCUTS.map((shortcut) => shortcut.id)).size).toBe(SHORTCUTS.length);
    for (const shortcut of SHORTCUTS) {
      expect(shortcut.help.length, shortcut.id).toBeGreaterThan(5);
      expect(code.includes(`isShortcut('${shortcut.id}'`) || (shortcut.scope === 'global' && code.includes(`id === '${shortcut.id}'`)), shortcut.id).toBe(true);
    }
  });

  it('OWN-D138 [unit] ⌘Z or Ctrl+Z undoes, with Shift it redoes, Ctrl+Y redoes and ⌘Y does not; Caps Lock changes nothing; Alt never counts', () => {
    expect(isShortcut('undo.last', { key: 'z', metaKey: true })).toBe(true);
    expect(isShortcut('undo.last', { key: 'z', ctrlKey: true })).toBe(true);
    expect(isShortcut('undo.last', { key: 'Z', ctrlKey: true })).toBe(true); // Caps Lock
    expect(isShortcut('undo.last', { key: 'Z', metaKey: true, shiftKey: true })).toBe(false);
    expect(isShortcut('undo.last', { key: 'z' })).toBe(false);
    expect(isShortcut('undo.last', { key: 'z', ctrlKey: true, altKey: true })).toBe(false);
    expect(isShortcut('redo.last', { key: 'Z', metaKey: true, shiftKey: true })).toBe(true);
    expect(isShortcut('redo.last', { key: 'y', ctrlKey: true })).toBe(true);
    expect(isShortcut('redo.last', { key: 'y', metaKey: true })).toBe(false);
    expect(matchesKey({ key: '+' }, { key: '+', shiftKey: true })).toBe(true); // some keyboards need Shift for it
  });

  it('OWN-D138 [unit] the map shows the keys of the machine, and leaves out what a reader cannot do', () => {
    expect(keyWords({ key: 'z', mod: true, shift: true }, true)).toEqual({ shown: '⇧⌘Z', spoken: 'Shift Command Z' });
    expect(keyWords({ key: 'z', mod: true, shift: true }, false)).toEqual({ shown: 'Ctrl+Shift+Z', spoken: 'Control Shift Z' });
    expect(keyWords({ key: 'y', ctrl: true }, true).shown).toBe('Ctrl+Y');
    const ids = (writer: boolean) => mapGroups(writer).flatMap((group) => group.shortcuts.map((shortcut) => shortcut.id));
    expect(ids(true)).toHaveLength(SHORTCUTS.length);
    expect(ids(false)).toContain('shortcuts.show');
    for (const id of ['undo.last', 'redo.last', 'edit.save', 'dependencies.resolve']) expect(ids(false), id).not.toContain(id);
  });

  it('OWN-D147-AC-16 [unit] `/` goes to the search box for everybody and N opens quick add for a writer only; both work everywhere and neither is a palette, a saved view or `s`', () => {
    const everywhere = SHORTCUTS.filter((shortcut) => shortcut.scope === 'global').map((shortcut) => shortcut.id);
    expect(everywhere).toEqual(['undo.last', 'redo.last', 'shortcuts.show', 'search.focus', 'quickAdd.open']);
    expect(isShortcut('search.focus', { key: '/' })).toBe(true);
    expect(isShortcut('search.focus', { key: '/', shiftKey: true })).toBe(true); // some keyboards need Shift for it
    expect(isShortcut('search.focus', { key: '/', ctrlKey: true })).toBe(false);
    expect(isShortcut('quickAdd.open', { key: 'n' })).toBe(true);
    expect(isShortcut('quickAdd.open', { key: 'N' })).toBe(true); // Caps Lock
    expect(isShortcut('quickAdd.open', { key: 'N', shiftKey: true })).toBe(false);
    for (const press of [{ key: 'n', metaKey: true }, { key: 'n', ctrlKey: true }, { key: 'n', altKey: true }]) expect(isShortcut('quickAdd.open', press), JSON.stringify(press)).toBe(false); // the browser's own New window
    const ids = (writer: boolean) => mapGroups(writer).flatMap((group) => group.shortcuts.map((shortcut) => shortcut.id));
    expect(ids(false)).toContain('search.focus');
    expect(ids(false)).not.toContain('quickAdd.open');
    expect(ids(true)).toContain('quickAdd.open');
    expect(keyWords({ key: '/' }, true)).toEqual({ shown: '/', spoken: 'Slash' });
    // what OWN-D138 dropped has no key
    const keys = (SHORTCUTS as readonly Shortcut[]).flatMap((shortcut) => shortcut.keys.map((spec) => `${spec.mod ? 'Mod+' : ''}${spec.key}`));
    for (const dropped of ['Mod+k', 's', 'c']) expect(keys, dropped).not.toContain(dropped);
    expect(SHORTCUTS.map((shortcut) => shortcut.id).join(' ')).not.toMatch(/palette|savedView|view\.save|deepLink/i);
  });
});
