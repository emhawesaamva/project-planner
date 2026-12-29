// R3-UNDO (OWN-D138, UI-145 to UI-147): the one place that offers, sends and says an undo or a redo: the toast after every save, ⌘Z and ⇧⌘Z, and the Undo
// history screen. An undo is the API's own `changes.undo` (a new, audited change set); the browser works nothing out: the page is read again after it.
import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, unwrap } from '../../api/client.ts';
import { ApiError } from '../../api/errors.ts';
import { createTurns, retryRateLimited, waitingText } from '../../api/rate-limit.ts';
import { refreshAfterWrite } from '../../api/writes.ts';
import type { OpenLink, Saved, Written } from '../../api/writes.ts';
import { forgetSaves } from '../entry/attempt.ts';
import { useToasts } from '../Toast.tsx';
import { sendReversal } from './reversals.ts';
import { createUndoLog, toastIdOf } from './undoLog.ts';
import type { UndoEntry } from './undoLog.ts';
import { NOTHING_TO_REDO, NOTHING_TO_UNDO, STILL_SAVING, blockersOf, refusalText, refusedForGood, savedToast } from './undoText.ts';
import type { Named, Reversal } from './undoText.ts';

/** Part 7 §2.5: a toast that carries Undo stays 12 s. */
export const UNDO_TOAST_MS = 12_000;

export interface UndoApi {
  /** Runs a save and holds ⌘Z until the server has answered, or the key would undo the change before the one just made. */
  during: <T>(work: () => Promise<T>) => Promise<T>;
  /** The one toast of an accepted save, with Undo when it made a change set. Returns a function that changes its words and keeps its Undo. */
  saved: (written: Saved, text: string, toastId?: string) => (more: string, durationMs: number) => void;
  undoLast: () => Promise<void>;
  redoLast: () => Promise<void>;
  /** One change set by id, from the history. Resolves with why it was refused, null when it was done; the toast says either. */
  reverse: (kind: Reversal, change: { id: string; text: string }) => Promise<string | null>;
  /** Signing out: another person may sign in. */
  forget: () => void;
}

const UndoContext = createContext<UndoApi | null>(null);
const BusyContext = createContext<string | null>(null);
/** The change set being undone or redone now. Apart from `useUndo`, so that an undo does not draw every field of a page again. */
export const useUndoBusy = (): string | null => useContext(BusyContext);
export function useUndo(): UndoApi {
  const undo = useContext(UndoContext);
  if (!undo) throw new Error('useUndo needs an UndoProvider');
  return undo;
}

/** The names of the records of a change set, for the refusal that names the one in the way; none when they cannot be read. */
async function namesIn(id: string): Promise<Named[]> {
  try {
    const found = await unwrap(api.GET('/changes/{changeSetId}', { params: { path: { changeSetId: id }, query: { expand: 'labels' } } }));
    return found.data.entities.map((entity) => ({ entityType: entity.entityType, entityId: entity.entityId, label: entity.label ?? null }));
  } catch {
    return [];
  }
}

export function UndoProvider({ children }: { children: ReactNode }) {
  const toasts = useToasts();
  const queryClient = useQueryClient();
  const [log] = useState(createUndoLog);
  const [turns] = useState(createTurns);
  const saving = useRef(0);
  const shown = useRef(new Set<string>()); // the toasts that offer Undo or Redo, taken away at sign-out
  const done = useRef(new Set<string>()); // a change set is undone once and redone once: a second press of the same button is no second request
  const [busy, setBusy] = useState<string | null>(null);

  /** The toast of one change in its present state: saved (Undo), undone (Redo), redone (Undo), or refused (no button). */
  const show = useCallback((toast: { toastId: string; body: string; testId: string; offer?: { kind: Reversal; entry: UndoEntry }; refused?: boolean; durationMs?: number; open?: OpenLink | undefined }, run: (kind: Reversal, entry: UndoEntry) => void) => {
    const { offer, open } = toast;
    // R3-NAV: Undo first, so it is the same button whatever else the toast offers; Open is there only while the record is (a saved change, not an undone one)
    const actions = [
      ...(offer ? [{ label: offer.kind === 'undo' ? 'Undo' : 'Redo', name: `${offer.kind === 'undo' ? 'Undo' : 'Redo'}: ${offer.entry.text}`, testId: `toast-button-${offer.kind}`, onClick: () => run(offer.kind, offer.entry) }] : []),
      ...(open ? [{ label: 'Open', name: `Open: ${toast.body}`, testId: 'toast-link-open', href: open.href, onClick: () => { toasts.dismiss(toast.toastId); open.go(); } }] : []),
    ];
    shown.current.add(toast.toastId);
    toasts.push({
      id: toast.toastId,
      body: toast.body,
      testId: toast.testId,
      durationMs: toast.durationMs ?? (offer || toast.refused ? UNDO_TOAST_MS : 8000),
      ...(toast.refused ? { kind: 'error' as const } : {}),
      ...(actions.length > 0 ? { actions } : {}),
    });
  }, [toasts]);

  const reverse = useCallback((kind: Reversal, entry: UndoEntry): Promise<string | null> => turns(async () => {
    const again = (next: Reversal, one: UndoEntry): void => { void reverse(next, one); };
    if (done.current.has(`${kind}/${entry.id}`)) return null;
    setBusy(entry.id);
    try {
      let written: Written;
      try {
        written = await retryRateLimited(() => sendReversal(kind, entry.id), { onWait: (seconds) => { if (seconds !== null) show({ toastId: entry.toastId, body: `${kind === 'undo' ? 'Undo' : 'Redo'}: ${entry.text} ${waitingText(seconds)}`, testId: 'toast-undo-waiting', durationMs: 60_000 }, again); } });
      } catch (error) {
        const final = refusedForGood(error);
        const names = final && blockersOf(error).length > 0 ? await namesIn(entry.id) : [];
        // an older change refused from its own toast stays: once the newer one of the same record is undone, the server accepts it
        const newest = (kind === 'undo' ? log.lastChange() : log.lastUndone())?.id === entry.id;
        if (final && (newest || !(error instanceof ApiError && error.status === 409))) log.drop(entry.id);
        const why = refusalText(kind, error, names);
        show({ toastId: entry.toastId, body: `${why} (${entry.text.replace(/\.$/, '')})`, testId: `toast-${kind}-blocked`, refused: true, ...(final ? {} : { offer: { kind, entry } }) }, again);
        if (final) await refreshAfterWrite(queryClient, { untilLimited: true, everything: true }).catch(() => undefined); // the page may be behind what is in the way
        return why;
      }
      done.current.add(`${kind}/${entry.id}`);
      if (kind === 'undo') {
        log.undone(entry);
        show({ toastId: entry.toastId, body: `Undone: ${entry.text}`, testId: 'toast-undone', offer: { kind: 'redo', entry } }, again);
      } else {
        const redone = written.changeSetId === null ? null : { id: written.changeSetId, text: entry.text, toastId: entry.toastId }; // the same toast goes on with the new change set
        log.redone(entry.id, redone);
        show({ toastId: entry.toastId, body: `Redone: ${entry.text}`, testId: 'toast-redone', ...(redone ? { offer: { kind: 'undo' as const, entry: redone } } : {}) }, again);
      }
      await refreshAfterWrite(queryClient, { untilLimited: true, everything: true }).catch(() => undefined); // a failed re-read shows its own error state
      return null;
    } finally {
      setBusy(null);
    }
  }), [log, queryClient, show, turns]);

  const value = useMemo((): UndoApi => {
    const say = (body: string, testId: string) => { toasts.push({ id: 'undo-note', body, testId }); };
    const last = async (kind: Reversal) => {
      if (saving.current > 0) { say(STILL_SAVING, 'toast-undo-saving'); return; }
      await turns(() => Promise.resolve()); // one that is under way ends first, or the key would name the same change twice
      const entry = kind === 'undo' ? log.lastChange() : log.lastUndone();
      if (!entry) { say(kind === 'undo' ? NOTHING_TO_UNDO : NOTHING_TO_REDO, 'toast-undo-none'); return; }
      await reverse(kind, entry);
    };
    return {
      async during(work) {
        saving.current += 1;
        try { return await work(); } finally { saving.current -= 1; }
      },
      saved(written, text, toastId) {
        const said = savedToast(written, text, toastId);
        const entry: UndoEntry | null = written.changeSetId === null ? null : { id: written.changeSetId, text: said.text, toastId: toastIdOf(written.changeSetId) };
        if (entry) log.saved(entry);
        const again = (kind: Reversal, one: UndoEntry): void => { void reverse(kind, one); };
        const put = (body: string, durationMs?: number): string | undefined => {
          if (entry) show({ toastId: entry.toastId, body, testId: said.testId, offer: { kind: 'undo', entry }, open: written.open, ...(durationMs ? { durationMs } : {}) }, again);
          else return toasts.push({ body, testId: said.testId, ...(durationMs ? { durationMs } : {}) });
          return undefined;
        };
        const plain = put(said.body);
        return (more, durationMs) => {
          if (entry && !log.stands(entry.id)) return; // undone meanwhile: its toast says so
          if (plain !== undefined) toasts.push({ id: plain, body: `${said.body} ${more}`, testId: said.testId, durationMs });
          else put(`${said.body} ${more}`, durationMs);
        };
      },
      undoLast: () => last('undo'),
      redoLast: () => last('redo'),
      reverse: (kind, change) => reverse(kind, log.find(change.id) ?? { ...change, toastId: toastIdOf(change.id) }),
      forget() {
        log.clear();
        forgetSaves();
        for (const id of shown.current) toasts.dismiss(id);
        shown.current.clear();
      },
    };
  }, [log, reverse, show, toasts, turns]);
  return <UndoContext.Provider value={value}><BusyContext.Provider value={busy}>{children}</BusyContext.Provider></UndoContext.Provider>;
}
