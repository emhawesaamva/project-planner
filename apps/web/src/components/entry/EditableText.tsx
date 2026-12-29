// OWN-D137: a displayed text that opens its editor when it is clicked, for content a button cannot hold: formatted text (paragraphs, lists, links), a chip with a
// link, the page's heading. The text is a plain container with a click; its button is empty, lies over it without taking the pointer (so words can be
// selected and links followed), carries the name `Edit <label>` and is where the keyboard goes: the focus ring is drawn around the whole text.
import type { MouseEvent, ReactNode, Ref } from 'react';
import { endedSelection } from './TextButton.tsx';

/** What inside the text keeps its own click. The heading's `tabindex="-1"` is not one of them. */
export const OWN_CLICK = 'a, button, input, select, textarea, label, summary, [role="button"], [role="link"]';

interface Press { clientX: number; clientY: number }
let pressed: Press | null = null; // where the button of the mouse went down on such a text; there is one pointer

/** Whether the click ended a drag: the pointer moved since the press, or Shift extended the selection. A click on words that are still selected is not one: the browser drops their selection only after the click. */
export const wasDrag = (from: Press | null, click: Press & { shiftKey: boolean }): boolean => click.shiftKey || from === null || Math.abs(click.clientX - from.clientX) + Math.abs(click.clientY - from.clientY) > 3;

/** Whether a click on the text opens the editor: not on a link or a control inside it, and not when it ended a drag that selected some of the text. */
export function textClickOpens(target: EventTarget, text: Element, dragged: boolean): boolean {
  const own = (target as Partial<Element>).closest?.(OWN_CLICK) ?? null;
  return !(own !== null && text.contains(own)) && !(dragged && endedSelection(text));
}

/** `onOpen` null: the text stays on the page while its editor is open, and is no way into it. */
export function EditableText({ label, testId, onOpen, openerRef, children }: { label: string; testId: string; onOpen: (() => void) | null; openerRef: Ref<HTMLButtonElement>; children: ReactNode }) {
  const tid = (suffix: string): string => `${testId}-${suffix}`; // the caller's `testId` follows the pattern (UI-062)
  return (
    <div
      className={onOpen ? 'entry-text entry-text-opens' : 'entry-text'}
      title={onOpen ? `Edit ${label}` : undefined}
      data-testid={tid(`display`)}
      onMouseDown={onOpen ? (event: MouseEvent<HTMLElement>) => { pressed = { clientX: event.clientX, clientY: event.clientY }; } : undefined}
      onClick={onOpen ? (event: MouseEvent<HTMLElement>) => { if (textClickOpens(event.target, event.currentTarget, wasDrag(pressed, event))) onOpen(); } : undefined}
    >
      {children}
      {onOpen ? <button ref={openerRef} type="button" className="entry-text-button" aria-label={`Edit ${label}`} data-testid={testId} onClick={onOpen} /> : null}
    </div>
  );
}
