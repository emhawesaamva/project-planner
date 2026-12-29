// UC-44, OWN-D112: a button whose words can be selected by dragging across them. A native button takes the press, so the text of a table cell that is one could not be
// copied. This is text with the role and the keys of a button: a plain click, Enter or Space presses it; a drag that selects its text does not.
import type { ComponentPropsWithRef, MouseEvent } from 'react';
import { rowClickOpens } from '../DataTable.tsx';

/** Whether the click that just ended was a drag that selected text of `element`. */
export const endedSelection = (element: Element): boolean => !rowClickOpens(false, window.getSelection(), element);

export function TextButton({ onPress, className, ...rest }: Omit<ComponentPropsWithRef<'span'>, 'onClick' | 'onKeyDown' | 'role' | 'tabIndex'> & { onPress: () => void }) {
  return (
    <span
      {...rest}
      role="button"
      tabIndex={0}
      className={`entry-textbutton${className ? ` ${className}` : ''}`}
      onClick={(event) => { if (!endedSelection(event.currentTarget)) onPress(); }}
      onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); onPress(); } }}
    />
  );
}

/**
 * UC-44: a browser never starts a selection inside a link, so the words of one cannot be copied by dragging across them. These props make it so: the drag selects
 * from the letter it started on to the one under the pointer, and the click that ends it is not followed. A plain click, the keyboard and a middle click are the link's own.
 */
export const selectableLink = {
  draggable: false, // the browser would drag the address instead
  onMouseDown: (event: MouseEvent<HTMLAnchorElement>) => {
    const from = event.button === 0 ? document.caretPositionFromPoint?.(event.clientX, event.clientY) : null;
    if (!from) return; // a browser without it keeps the link as it was
    const listening = new AbortController();
    window.getSelection()?.removeAllRanges();
    document.addEventListener('mousemove', (move) => {
      const to = document.caretPositionFromPoint?.(move.clientX, move.clientY);
      if (to) window.getSelection()?.setBaseAndExtent(from.offsetNode, from.offset, to.offsetNode, to.offset);
    }, { signal: listening.signal });
    document.addEventListener('mouseup', () => listening.abort(), { signal: listening.signal, capture: true });
  },
  onClick: (event: MouseEvent<HTMLAnchorElement>) => { if (event.detail > 0 && endedSelection(event.currentTarget)) event.preventDefault(); },
};
