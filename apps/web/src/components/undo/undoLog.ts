// R3-UNDO (OWN-D138, UI-145): the changes this browser session made, newest last, and the ones it has just undone. Only change set ids the session itself
// received are here, so ⌘Z can never reach a change of the connector, of the API or of another window. Kept in memory: a reload starts an empty one, and
// signing out clears it. Pure: no React, no I/O.

export interface UndoEntry {
  /** The change set an undo (or, once undone, a redo) names. */
  id: string;
  /** What the toast said about it, without a warning. */
  text: string;
  /** The toast that shows it: an undo by key or in the history replaces that toast, so no Undo is offered twice. */
  toastId: string;
}

/** UI-145: the client stack holds at most this many. */
export const MAX_ENTRIES = 50;
export const toastIdOf = (changeSetId: string): string => `change-${changeSetId}`;

export interface UndoLog {
  /** A change was saved. What was undone before it can no longer be redone by key. */
  saved: (entry: UndoEntry) => void;
  lastChange: () => UndoEntry | null;
  lastUndone: () => UndoEntry | null;
  find: (id: string) => UndoEntry | null;
  /** Whether it is a change that has not been undone since. */
  stands: (id: string) => boolean;
  undone: (entry: UndoEntry) => void;
  /** `again` is the new change set the redo made; null when it changed nothing. */
  redone: (id: string, again: UndoEntry | null) => void;
  /** The server refused it for good: the key goes on to the change before it. */
  drop: (id: string) => void;
  clear: () => void;
}

export function createUndoLog(): UndoLog {
  let changes: UndoEntry[] = [];
  let undone: UndoEntry[] = [];
  const add = (list: UndoEntry[], entry: UndoEntry): UndoEntry[] => [...list.filter((one) => one.id !== entry.id), entry].slice(-MAX_ENTRIES);
  const without = (list: UndoEntry[], id: string): UndoEntry[] => list.filter((one) => one.id !== id);
  return {
    saved(entry) { changes = add(changes, entry); undone = []; },
    lastChange: () => changes.at(-1) ?? null,
    lastUndone: () => undone.at(-1) ?? null,
    find: (id) => [...changes, ...undone].find((one) => one.id === id) ?? null,
    stands: (id) => changes.some((one) => one.id === id),
    undone(entry) { changes = without(changes, entry.id); undone = add(undone, entry); },
    redone(id, again) { undone = without(undone, id); if (again) changes = add(changes, again); },
    drop(id) { changes = without(changes, id); undone = without(undone, id); },
    clear() { changes = []; undone = []; },
  };
}
