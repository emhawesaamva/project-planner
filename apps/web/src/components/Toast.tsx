// UI 2.5 Toast: bottom-left stack of at most 3, 8 s by default, paused on hover and focus; `role="status"`, errors
// `role="alert"`. R3-UNDO: a toast that is pushed again under its id is the same toast with new words (Undo becomes Redo): its time starts again and the
// keyboard stays in it. A long name wraps and the toast keeps its width (UI-925).
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from './Button.tsx';

export interface ToastAction {
  label: string;
  /** Its accessible name when the label alone does not say what it acts on; it starts with the label. */
  name?: string;
  testId?: string;
  onClick: () => void;
  /** R3-NAV: the action is a link to this address; `onClick` moves there inside the app (the toasts are drawn outside the router). */
  href?: string;
}
export interface ToastSpec {
  /** Pass an id to replace a toast of the same kind instead of stacking a second one. */
  id?: string;
  kind?: 'info' | 'error';
  testId?: string;
  body: ReactNode;
  actions?: ToastAction[];
  /** Milliseconds before it dismisses itself; `null` keeps it until dismissed. Default 8000. */
  durationMs?: number | null;
}

interface ToastApi {
  push: (toast: ToastSpec) => string;
  dismiss: (id: string) => void;
  /**
   * OWN-D150 (d): while a modal dialog must stay open over a toast that is still to be used ("Add another" of quick add), the toasts are drawn inside that
   * dialog: a modal dialog makes everything outside it inert, so a toast left in the page could be seen and not used. `null` puts them back in the page.
   */
  above: (dialog: HTMLElement | null) => void;
}
const ToastContext = createContext<ToastApi | null>(null);

export function useToasts(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error('useToasts needs a ToastProvider');
  return api;
}

interface Stored extends ToastSpec { id: string; /** Goes up each time the toast is pushed again. */ turn: number }
const MAX_TOASTS = 3;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Stored[]>([]);
  const counter = useRef(0);
  const dismiss = useCallback((id: string) => setToasts((current) => current.filter((toast) => toast.id !== id)), []);
  const push = useCallback((toast: ToastSpec) => {
    const id = toast.id ?? `toast${(counter.current += 1)}`;
    setToasts((current) => {
      const before = current.find((existing) => existing.id === id);
      // one that is on screen keeps its place in the stack
      return before ? current.map((existing) => (existing === before ? { ...toast, id, turn: before.turn + 1 } : existing)) : [...current, { ...toast, id, turn: 0 }].slice(-MAX_TOASTS);
    });
    return id;
  }, []);
  const [home, setHome] = useState<HTMLElement | null>(null);
  const api = useMemo(() => ({ push, dismiss, above: setHome }), [push, dismiss]);
  const host = (
    <div className="toast-host" data-in-dialog={home ? '' : undefined}>
      {toasts.map((toast) => (
        <ToastView key={toast.id} toast={toast} dismiss={dismiss} />
      ))}
    </div>
  );
  return (
    <ToastContext.Provider value={api}>
      {children}
      {home ? createPortal(host, home) : host}
    </ToastContext.Provider>
  );
}

function ToastView({ toast, dismiss }: { toast: Stored; dismiss: (id: string) => void }) {
  const [paused, setPaused] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const focused = useRef(false);
  const duration = toast.durationMs === undefined ? 8000 : toast.durationMs;
  const { id, turn } = toast;
  // the button that had the keyboard may be gone with the old words: the toast keeps the keyboard, on its Dismiss button
  useLayoutEffect(() => {
    if (focused.current && !ref.current?.contains(document.activeElement)) close.current?.focus();
  }, [turn]);
  useEffect(() => {
    if (duration === null || paused) return undefined;
    const timer = setTimeout(() => dismiss(id), duration);
    return () => clearTimeout(timer);
  }, [duration, paused, dismiss, id, turn]);
  return (
    <div
      ref={ref}
      className={toast.kind === 'error' ? 'toast toast-error' : 'toast'}
      role={toast.kind === 'error' ? 'alert' : 'status'}
      data-testid={toast.testId}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(focused.current)}
      onFocus={() => { focused.current = true; setPaused(true); }}
      onBlur={(event) => { if (event.currentTarget.contains(event.relatedTarget)) return; focused.current = false; setPaused(event.currentTarget.matches(':hover')); }}
    >
      <div className="toast-body">{toast.body}</div>
      {toast.actions?.map((action, index) => (
        // keyed by place: when Undo becomes Redo it is the same button, so the keyboard stays on it. The second click of a double click is not a second answer.
        action.href !== undefined
          // a plain click moves inside the app; with a modifier key the browser opens the address itself (a new tab)
          ? <a key={index} className="btn btn-secondary btn-sm" href={action.href} data-testid={action.testId} aria-label={action.name} onClick={(event) => { if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); action.onClick(); }}>{action.label}</a>
          : <Button key={index} size="sm" testId={action.testId} aria-label={action.name} onClick={(event) => { if (event.detail < 2) action.onClick(); }}>{action.label}</Button>
      ))}
      <Button ref={close} size="sm" variant="ghost" aria-label="Dismiss" onClick={() => dismiss(id)}><span aria-hidden="true">×</span></Button>
    </div>
  );
}
