// UI 2.5 Dialog (Release 1: sign-in only). The native `<dialog>` gives the focus trap, Esc handling and focus return;
// no script-injected style is needed, so CSP stays strict (SEC-340).
// UC-38: the dialog is open exactly while `open` is true. Esc only ASKS the owner to close it (`onClose`); the owner may refuse (a save is
// pending), and then the native dialog must stay open too: left to itself the browser closes it, the owner still believes it is open, and
// the buttons that open it do nothing afterwards.
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';
import { useIsFetching } from '@tanstack/react-query';
import { LIMITED_TEXT, retryWait } from '../api/rate-limit.ts';

export interface DialogProps {
  open: boolean;
  title: string;
  children: ReactNode;
  testId?: string;
  /** OWN-D82: the id of a line that says what the dialog is about; it is read out with the title. */
  describedBy?: string;
  /** Called when the user asks to dismiss it (Esc). The owner closes it by setting `open` to false, or leaves it open. Omit for a dialog that must be answered. */
  onClose?: () => void;
}

/** Whether a dialog the browser closed by itself must be shown again: its owner still holds it open and it is not showing. */
export const reopenAfterNativeClose = (wantedOpen: boolean, showing: boolean): boolean => wantedOpen && !showing;

type Dismiss = RefObject<(() => void) | null>;
const DismissContext = createContext<Dismiss | null>(null);

/** OWN-D71: what Esc does in the dialog around the caller, in place of its `onClose`: a form in it knows whether it was changed, its owner does not. */
export function useDialogDismiss(dismiss: () => void): void {
  const slot = useContext(DismissContext);
  useEffect(() => {
    if (!slot) return undefined;
    slot.current = dismiss;
    return () => { slot.current = null; };
  });
}

/** The dialogs that are open, in the order they were opened: the last one is on top. */
const showing: HTMLDialogElement[] = [];

/**
 * Shows a dialog the browser closed by itself: the keyboard goes back to the control that had it (`showModal` alone takes the first one), and the
 * dialogs that were above it stay above (OWN-D71: the question asked by that same Esc).
 */
function showAgain(dialog: HTMLDialogElement, had: HTMLElement | null): void {
  const above = showing.slice(showing.indexOf(dialog) + 1);
  dialog.showModal();
  had?.focus();
  for (const one of above) {
    one.close();
    one.showModal();
  }
}

/**
 * Owner 2026-12-30: a read that waits for the end of a 429 is said in the dialog that is open. The toast of the page is behind a modal dialog, where nobody can use
 * it and a screen reader does not say it. Gone as soon as the read is sent again and answered. A dry run and a save have their own line (`usePreview`, `WaitingLine`).
 */
function ReadsWaiting() {
  const waiting = useIsFetching({ predicate: ({ state }) => retryWait(state.fetchFailureReason) !== null }) > 0;
  return <div role="status" data-testid="dialog-limited">{waiting ? <p>{LIMITED_TEXT}</p> : null}</div>;
}

export function Dialog({ open, title, children, testId, describedBy, onClose }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const wanted = useRef(open);
  const dismiss: Dismiss = useRef(null);
  const focused = useRef<HTMLElement | null>(null);
  // OWN-D71: with the commit, not after it: an answer to a question on top is carried out as soon as that question is gone (`UnsavedGuard`)
  useLayoutEffect(() => { wanted.current = open; }, [open]);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return undefined;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
    focused.current = open ? focused.current : null;
    if (!open) return undefined;
    showing.push(dialog);
    return () => { showing.splice(showing.indexOf(dialog), 1); };
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby={titleId}
      aria-describedby={open ? describedBy : undefined}
      data-testid={testId}
      onCancel={(event) => {
        event.preventDefault(); // the owner decides: `open` going false closes it (the effect above)
        (dismiss.current ?? onClose)?.();
      }}
      onClose={(event) => {
        // a browser may close a dialog whose `cancel` was refused (a second Esc in a row): put it back while the owner still wants it open
        const dialog = event.currentTarget;
        if (reopenAfterNativeClose(wanted.current, dialog.open)) showAgain(dialog, focused.current);
      }}
      onFocus={(event) => { focused.current = event.target; }}
    >
      {open ? (
        <DismissContext.Provider value={dismiss}>
          <h2 id={titleId}>{title}</h2>
          <ReadsWaiting />
          {children}
        </DismissContext.Provider>
      ) : null}
    </dialog>
  );
}
