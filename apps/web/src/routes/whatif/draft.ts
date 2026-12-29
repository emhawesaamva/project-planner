// R3-WHATIF (OWN-D138, OWN-D144): the what-if starts that are not saved. They live in this browser tab: in memory, mirrored to `sessionStorage` so that a
// reload keeps them, and signing out clears them. Only ids and dates are kept, never a name. No other screen reads them.
import { useSyncExternalStore } from 'react';

export interface DraftMove {
  /** The what-if start. */
  start: string;
  /** The saved start the planner saw when they chose it: another one now is a conflict. */
  base: string | null;
}
/** By project id. */
export type Draft = Readonly<Record<string, DraftMove>>;
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export const DRAFT_KEY = 'pp.whatif';
const NONE: Draft = {};
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** What was stored, or nothing when it is not a draft (another version of the app, a changed value). */
export function readDraft(text: string | null): Draft {
  if (text === null) return NONE;
  let stored: unknown;
  try { stored = JSON.parse(text); } catch { return NONE; }
  if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) return NONE;
  const isMove = (move: unknown): move is DraftMove => {
    if (move === null || typeof move !== 'object') return false;
    const { start, base } = move as Record<string, unknown>;
    return typeof start === 'string' && DAY.test(start) && (base === null || (typeof base === 'string' && DAY.test(base)));
  };
  return Object.fromEntries(Object.entries(stored).filter((entry): entry is [string, DraftMove] => isMove(entry[1])).map(([id, { start, base }]) => [id, { start, base }]));
}

export function createDraftStore(storage: () => Store | null) {
  // storage may be blocked (UI-914): the draft then lasts until the page is loaded again
  const stored = <T>(use: (store: Store) => T): T | null => { try { const store = storage(); return store ? use(store) : null; } catch { return null; } };
  let draft = readDraft(stored((store) => store.getItem(DRAFT_KEY)));
  const listeners = new Set<() => void>();
  const put = (next: Draft): void => {
    draft = next;
    stored((store) => { if (Object.keys(next).length === 0) store.removeItem(DRAFT_KEY); else store.setItem(DRAFT_KEY, JSON.stringify(next)); });
    for (const listener of listeners) listener();
  };
  return {
    get: (): Draft => draft,
    subscribe: (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    /** `current` is the saved start on screen: a what-if start that equals it is no change. */
    set(id: string, start: string, current: string | null): void {
      const { [id]: _was, ...rest } = draft;
      void _was;
      put(start === current ? rest : { ...rest, [id]: { start, base: current } });
    },
    drop(ids: readonly string[]): void {
      const gone = ids.filter((id) => id in draft);
      if (gone.length > 0) put(Object.fromEntries(Object.entries(draft).filter(([id]) => !gone.includes(id))));
    },
    clear(): void { if (Object.keys(draft).length > 0) put(NONE); },
  };
}

export const whatIfDraft = createDraftStore(() => (typeof window === 'undefined' ? null : window.sessionStorage));
export const useDraft = (): Draft => useSyncExternalStore(whatIfDraft.subscribe, whatIfDraft.get);
