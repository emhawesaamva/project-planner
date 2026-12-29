// R3-UNDO (UI-130, UI-131): the shortcuts that work everywhere (R3-NAV added `/` and `N`), and the map that `?` opens. Both use the registry (components/shortcuts.ts).
import { useEffect, useRef } from 'react';
import { Button, Dialog, useUndo } from '../components/index.ts';
import { SCOPES, keyWords, mapGroups, shortcutFor } from '../components/shortcuts.ts';
import type { ScopeId } from '../components/shortcuts.ts';

const NOT_TEXT = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image']);
/** The keyboard is in something one types in: there ⌘Z undoes the typing and `?` is a letter. */
const isTyping = (element: Element | null): boolean => element !== null && (
  element instanceof HTMLTextAreaElement || (element instanceof HTMLInputElement && !NOT_TEXT.has(element.type)) || (element instanceof HTMLElement && element.isContentEditable));

/**
 * The scopes the keyboard is in, from the page itself (`data-shortcuts`). None while a dialog is open, a text field has the keyboard, or an editor in place
 * has it (its Save button too): what is typed there is not saved yet, so an undo would be of something else.
 */
function activeScopes(): ScopeId[] {
  const active = document.activeElement;
  if (document.querySelector('dialog[open]') || isTyping(active) || active?.closest('.entry-edit')) return [];
  const scopes: ScopeId[] = active?.closest('[role="menu"]') ? ['menu'] : [];
  for (let at = active?.closest<HTMLElement>('[data-shortcuts]') ?? null; at; at = at.parentElement?.closest<HTMLElement>('[data-shortcuts]') ?? null) {
    const scope = at.dataset.shortcuts;
    if (scope !== undefined && scope in SCOPES) scopes.push(scope as ScopeId);
  }
  return [...scopes, 'global'];
}

/** Listens on the window, after every control: a key one of them has used is not used again. */
export function useGlobalShortcuts(writer: boolean, on: { map: () => void; search: () => void; add: () => void }): void {
  const undo = useUndo();
  const run = useRef<(id: string) => void>(() => undefined);
  useEffect(() => {
    run.current = (id) => {
      if (id === 'shortcuts.show') on.map();
      else if (id === 'search.focus') on.search(); // R3-NAV
      else if (id === 'quickAdd.open') on.add();
      else if (id === 'undo.last') void undo.undoLast();
      else if (id === 'redo.last') void undo.redoLast();
    };
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const found = shortcutFor(event, activeScopes());
      if (found?.scope !== 'global' || (found.writes && !writer)) return; // another scope's key is its own handler's
      event.preventDefault();
      if (!event.repeat) run.current(found.id); // a key held down is one press
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [writer]);
}

const isMac = (): boolean => /mac|iphone|ipad/i.test(navigator.platform);

export function ShortcutsDialog({ open, writer, onClose }: { open: boolean; writer: boolean; onClose: () => void }) {
  const mac = isMac();
  return (
    <Dialog open={open} title="Keyboard shortcuts" testId="dialog-shortcuts" onClose={onClose}>
      {/* it takes the keyboard when the dialog opens, so the arrow keys scroll it from the top */}
      <div className="shortcuts-scroll" role="region" aria-label="List of shortcuts" tabIndex={0}>
      {mapGroups(writer).map((group) => (
        <section key={group.scope} aria-labelledby={`shortcuts-${group.scope}`} data-testid={`shortcut-group-${group.scope}`}>
          <h3 id={`shortcuts-${group.scope}`}>{group.title}</h3>
          <dl className="shortcuts-list">
            {group.shortcuts.map((shortcut) => (
              <div key={shortcut.id} className="shortcuts-row" data-testid={`shortcut-row-${shortcut.id.replace('.', '-')}`}>
                <dt>{shortcut.help}</dt>
                <dd>
                  {shortcut.keys.map((spec, index) => {
                    const words = keyWords(spec, mac);
                    return <span key={words.shown}>{index > 0 ? ' or ' : ''}<kbd aria-hidden="true">{words.shown}</kbd><span className="sr-only">{words.spoken}</span></span>;
                  })}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      </div>
      <div className="dialog-actions"><Button testId="shortcut-button-close" onClick={onClose}>Close</Button></div>
    </Dialog>
  );
}
