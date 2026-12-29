// R2-PAGE step 1 (UI-030, UI-031, UI-170, UI-171): the state of one field edited in place, as a pure reducer so a unit test can drive it.
//   view -> edit (click or Enter) -> saving (Enter or Save) -> view (accepted)
//                                                           -> edit, the typed text kept and the error under the field (403, 422, network)
//                                                           -> conflict (409 `version_conflict`): the message, the current value, Reload
// Esc or Cancel in edit restores the value and sends nothing. While a save is in flight Esc and Cancel are ignored and a second save is not sent.
import { isShortcut } from '../shortcuts.ts';
export type EditState =
  | { mode: 'view' }
  | { mode: 'edit'; draft: string; error: string | null }
  | { mode: 'saving'; draft: string }
  | { mode: 'conflict'; draft: string; message: string };

export type EditEvent =
  | { type: 'open'; text: string }
  | { type: 'type'; text: string }
  | { type: 'invalid'; error: string }
  | { type: 'submit' }
  | { type: 'saved' }
  | { type: 'failed'; error: string }
  | { type: 'conflict'; message: string }
  | { type: 'keep' }
  | { type: 'cancel' }
  | { type: 'reload' };

export const VIEW: EditState = { mode: 'view' };

export function editReducer(state: EditState, event: EditEvent): EditState {
  switch (event.type) {
    case 'open': return state.mode === 'view' ? { mode: 'edit', draft: event.text, error: null } : state;
    case 'type': return state.mode === 'edit' ? { mode: 'edit', draft: event.text, error: null } : state;
    case 'invalid': return state.mode === 'edit' ? { ...state, error: event.error } : state;
    case 'submit': return state.mode === 'edit' ? { mode: 'saving', draft: state.draft } : state;
    case 'saved': return state.mode === 'saving' ? VIEW : state;
    case 'failed': return state.mode === 'saving' ? { mode: 'edit', draft: state.draft, error: event.error } : state; // rolled back; what was typed is kept
    case 'conflict': return state.mode === 'saving' ? { mode: 'conflict', draft: state.draft, message: event.message } : state;
    case 'keep': return state.mode === 'conflict' ? { mode: 'saving', draft: state.draft } : state; // OWN-D111: "Keep mine" sends what was typed again
    case 'cancel': return state.mode === 'edit' ? VIEW : state; // not while saving
    case 'reload': return state.mode === 'conflict' ? VIEW : state;
    default: return state;
  }
}

/** What a key does in an edit field: Enter saves a one-line field, Ctrl or ⌘ + Enter saves a text area, Esc cancels. */
export function keyAction(event: { key: string; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; isComposing?: boolean }, multiline: boolean): 'save' | 'cancel' | null {
  if (event.isComposing) return null;
  if (isShortcut('edit.cancel', event)) return 'cancel';
  if (isShortcut('edit.saveLong', event) || (!multiline && isShortcut('edit.save', event))) return 'save';
  return null;
}
