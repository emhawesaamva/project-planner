// OWN-D67 (UI-173 (a) and (b)): the page asks before it is left with an edit that is not saved. A move to another page inside the app (a link,
// a row, the browser's Back) is held by the router's blocker and answered in the app's own dialog; closing or reloading the tab arms
// `beforeunload` (the browser's own prompt is the only one possible there). A move that stays on the page (a row link, a drawer) is not asked
// about: the edit stays open. Mounted once by the page that holds the edits.
// OWN-D71: the same dialog asks when Cancel or Esc would drop a changed edit; Discard then drops that edit only and the page stays.
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { useBlocker } from 'react-router';
import { Button } from '../Button.tsx';
import { Dialog } from '../Dialog.tsx';
import { dirtyEdits } from './dirty.ts';

export const UNSAVED_TITLE = 'Discard your edit?';
export const UNSAVED_TEXT = 'You have an edit that is not saved.';
export const UNSAVED_KEEP = 'Keep editing';
export const UNSAVED_LEAVE = 'Discard';

/** The guards the pages have mounted (a page has one or none): the shell adds its own only where there is none, as a router holds one blocker. */
const pageGuards = (() => {
  let count = 0;
  const listeners = new Set<() => void>();
  const change = (by: number) => { count += by; for (const listener of [...listeners]) listener(); };
  return { mount: () => { change(1); return () => change(-1); }, count: () => count, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } };
})();

/**
 * R3-NAV (OWN-D147): the guard of a dialog the shell opens over any page (quick add). Mounted while that dialog is open, it shows the question on a
 * page that has no guard of its own (Home, Quarters, Search), and is nothing on a page that has one.
 */
export function ShellUnsavedGuard() {
  const pages = useSyncExternalStore(pageGuards.subscribe, pageGuards.count);
  return pages === 0 ? <UnsavedGuard shell /> : null;
}

/** `view` (OWN-D112): the page draws another view for another query (Projects: the layout, the grouping, the filters), which would take an open cell with it: that move asks too. `shell`: the shell's own (`ShellUnsavedGuard`). */
export function UnsavedGuard({ view = false, shell = false }: { view?: boolean; shell?: boolean } = {}) {
  useLayoutEffect(() => (shell ? undefined : pageGuards.mount()), [shell]);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    const held = (currentLocation.pathname !== nextLocation.pathname || (view && currentLocation.search !== nextLocation.search)) && dirtyEdits.any();
    if (held) dirtyEdits.setMoveHeld(true); // OWN-D173: a filter just typed must not take the place of the move that is asked about
    return held;
  });
  useEffect(() => () => dirtyEdits.setMoveHeld(false), []);
  const blocked = blocker.state === 'blocked';

  useEffect(() => {
    const onUnload = (event: BeforeUnloadEvent) => {
      if (!dirtyEdits.any()) return;
      event.preventDefault();
      event.returnValue = true; // browsers that do not yet read `preventDefault` here
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, []);

  // OWN-D71: Cancel or Esc in a changed edit asks here too, so there is one question however it was reached. It goes away by itself when the edit does.
  const asked = useSyncExternalStore(dirtyEdits.subscribe, dirtyEdits.asked);
  const open = blocked || asked !== null;
  useEffect(() => { if (blocked) dirtyEdits.holdAll(); }, [blocked]);

  // what follows an answer runs once the dialog has closed: until then the page is inert, and the close itself would take the focus elsewhere
  const afterClose = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (open) return;
    const next = afterClose.current;
    afterClose.current = null;
    next?.();
  }, [open]);

  const keep = () => {
    if (!open) return;
    afterClose.current = (asked ?? dirtyEdits.latest())?.focus ?? null;
    dirtyEdits.answered();
    dirtyEdits.setMoveHeld(false);
    if (blocked) blocker.reset();
  };
  const leave = () => {
    if (!open) return;
    if (blocked) { // the page is left with every edit, also when the question was first asked by Cancel
      dirtyEdits.answered();
      dirtyEdits.setMoveHeld(false);
      dirtyEdits.discardAll();
      blocker.proceed();
      return;
    }
    afterClose.current = asked?.discard ?? null;
    dirtyEdits.answered();
  };

  return (
    <Dialog open={open} title={UNSAVED_TITLE} testId="dialog-unsaved" onClose={keep}>
      <p>{UNSAVED_TEXT}</p>
      <div className="dialog-actions">
        <Button testId="dialog-unsaved-keep" onClick={keep}>{UNSAVED_KEEP}</Button>
        <Button variant="danger" testId="dialog-unsaved-leave" onClick={leave}>{UNSAVED_LEAVE}</Button>
      </div>
    </Dialog>
  );
}
