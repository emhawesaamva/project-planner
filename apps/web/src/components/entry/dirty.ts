// OWN-D67 (UI-173 (a) and (b)): which edits of the page hold text that is not saved. A field in place registers while its text differs from
// what it opened with; an entry dialog while its values differ from what it opened with. The guard (`UnsavedGuard.tsx`) asks before the page
// is left while any is registered. Nothing is stored anywhere: there is no draft autosave.
// OWN-D71: Cancel and Esc go through the function `useDirtyEdit` returns: a changed edit is asked about in the guard's one dialog first (`ask`),
// an unchanged one closes at once.
import { useLayoutEffect, useRef } from 'react';

export interface DirtyEdit {
  /** Puts the keyboard back in the edit (after "Keep editing"). */
  focus?: () => void;
  /** Drops the edit (after "Discard"). It never asks: the planner has answered. */
  discard?: () => void;
  /** Called when the question about the edit opens: ends a save that waits to be sent again, so nothing is sent while the planner decides. */
  hold?: () => void;
}

export interface DirtyRegistry {
  /** Registers an edit; the returned function takes it out again. */
  add: (edit: DirtyEdit) => () => void;
  any: () => boolean;
  /** The edit registered last: the one the planner touched most recently. */
  latest: () => DirtyEdit | null;
  discardAll: () => void;
  /** Every edit is asked about at once (the page is being left). */
  holdAll: () => void;
  /** OWN-D71: asks about one registered edit (Cancel or Esc in it). */
  ask: (edit: DirtyEdit) => void;
  /** The edit being asked about; null when it was answered, or when the edit was saved or went away meanwhile. */
  asked: () => DirtyEdit | null;
  answered: () => void;
  /** OWN-D173: a move away from the edit is held and asked about; true until the answer. Known at once, before the question is drawn. */
  moveHeld: () => boolean;
  setMoveHeld: (held: boolean) => void;
  /** Told when `asked` changes, and when the last edit is saved, dropped or as it was (a filter it held then counts). */
  subscribe: (listener: () => void) => () => void;
}

export function createDirtyRegistry(): DirtyRegistry {
  const edits = new Set<DirtyEdit>();
  const listeners = new Set<() => void>();
  let asked: DirtyEdit | null = null;
  let moveHeld = false;
  const tell = () => { for (const listener of [...listeners]) listener(); };
  const setAsked = (edit: DirtyEdit | null) => {
    if (asked === edit) return;
    asked = edit;
    tell();
  };
  return {
    add(edit) {
      edits.add(edit);
      return () => {
        edits.delete(edit);
        if (asked === edit) setAsked(null);
        else if (edits.size === 0) tell();
      };
    },
    any: () => edits.size > 0,
    latest: () => [...edits].at(-1) ?? null,
    discardAll() {
      for (const edit of [...edits]) edit.discard?.();
    },
    holdAll() {
      for (const edit of [...edits]) edit.hold?.();
    },
    ask(edit) {
      if (!edits.has(edit) || asked === edit) return;
      setAsked(edit);
      edit.hold?.();
    },
    asked: () => asked,
    answered: () => setAsked(null),
    moveHeld: () => moveHeld,
    setMoveHeld(held) { moveHeld = held; },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

/** The one registry of the app: a page has one guard. */
export const dirtyEdits = createDirtyRegistry();

/**
 * OWN-D141: runs `go` (closing a drawer, showing another record in it) at once, or after "Discard" when the page holds an edit that is not saved.
 * "Keep editing" goes back to that edit. The page mounts `UnsavedGuard`, which shows the question.
 */
export function leaveEdit(go: () => void, registry: DirtyRegistry = dirtyEdits): void {
  const edit = registry.latest();
  if (edit === null) { go(); return; }
  const question: DirtyEdit = {
    focus: () => { remove(); edit.focus?.(); },
    discard: () => { remove(); registry.discardAll(); go(); },
    hold: () => edit.hold?.(),
  };
  const remove = registry.add(question);
  registry.ask(question);
}

/** Whether a form's values differ from the ones it opened with. */
export function valuesChanged(initial: Readonly<Record<string, string>>, values: Readonly<Record<string, string>>): boolean {
  return [...new Set([...Object.keys(initial), ...Object.keys(values)])].some((key) => (initial[key] ?? '') !== (values[key] ?? ''));
}

/**
 * OWN-D92: `values` with every date field that still reads as the day it opened with put back to its opening text, so the same day written another
 * way (`2026-12-18` over `12/18/26`) is not a change. `dayOf`: the day a field reads as; undefined when its text is not a date.
 */
export function withSameDays<V extends Record<string, string>>(opened: V, values: V, dateFields: readonly (keyof V & string)[], dayOf: (field: keyof V & string, values: V) => unknown): V {
  const same = dateFields.filter((field) => { const day = dayOf(field, values); return day !== undefined && day === dayOf(field, opened); });
  return same.length === 0 ? values : { ...values, ...Object.fromEntries(same.map((field) => [field, opened[field]])) };
}

/**
 * Registers the edit while `dirty` is true, and takes it out when it is saved, cancelled or gone from the page. Returns what Cancel and Esc do
 * (OWN-D71): ask while the edit is registered, else drop it at once. The page that holds the edit mounts `UnsavedGuard`, which shows the question.
 */
export function useDirtyEdit(dirty: boolean, edit: DirtyEdit): () => void {
  const current = useRef(edit);
  const held = useRef<DirtyEdit | null>(null);
  // with the commit: an edit just dropped does not hold a move that follows at once
  useLayoutEffect(() => { current.current = edit; });
  useLayoutEffect(() => {
    if (!dirty) return undefined;
    const mine: DirtyEdit = { focus: () => current.current.focus?.(), discard: () => current.current.discard?.(), hold: () => current.current.hold?.() };
    const remove = dirtyEdits.add(mine);
    held.current = mine;
    return () => { held.current = null; remove(); };
  }, [dirty]);
  return () => { if (held.current) dirtyEdits.ask(held.current); else current.current.discard?.(); };
}
