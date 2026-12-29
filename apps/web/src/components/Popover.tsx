// UI 2.5 Popover: anchored, Esc closes and focus returns to the trigger (before anything else reacts to Esc, UI-051),
// a click outside closes. It traps focus only when it holds a form, which a Release 1 popover never does.
import { createContext, useContext, useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Button } from './Button.tsx';
import { isShortcut } from './shortcuts.ts';
import { useFloating } from './useFloating.ts';
import type { Placement } from './floating.ts';
import type { ButtonVariant } from './Button.tsx';

export interface PopoverProps {
  /** Visible text of the trigger button (also its accessible name unless `triggerLabel` is given). */
  trigger: ReactNode;
  triggerLabel?: string;
  triggerVariant?: ButtonVariant;
  triggerSize?: 'sm' | 'md';
  children: ReactNode;
  testId?: string;
  triggerTestId?: string;
  panelLabel?: string;
  wrapClass?: 'popover' | 'menu-wrap';
  panelClass?: 'popover-panel' | 'menu-panel' | 'rail-more-panel';
  /** OWN-D83: `end` lines the panel up with the right edge of its button. */
  align?: Placement['align'];
  /** OWN-D83: the side it opens on when there is room; below by default. */
  side?: Placement['side'];
}

const CloseContext = createContext<() => void>(() => undefined);
/** Closes the popover around the caller and puts the keyboard back on its button: for an item that opens something else. */
export const usePopoverClose = (): (() => void) => useContext(CloseContext);

export function Popover({ trigger, triggerLabel, triggerVariant = 'secondary', triggerSize = 'md', children, testId, triggerTestId, panelLabel, wrapClass = 'popover', panelClass = 'popover-panel', align = 'start', side = 'below' }: PopoverProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  useFloating(open, panelRef, () => buttonRef.current?.getBoundingClientRect(), { align, side }); // OWN-D83: in front of everything, never cut off

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event: PointerEvent) => {
      if (wrapRef.current && event.target instanceof Node && !wrapRef.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [open]);

  return (
    <div
      ref={wrapRef}
      className={wrapClass}
      onKeyDown={(event) => {
        if (isShortcut('menu.close', event) && open) {
          event.stopPropagation();
          event.preventDefault();
          setOpen(false);
          buttonRef.current?.focus();
        }
      }}
    >
      <Button ref={buttonRef} variant={triggerVariant} size={triggerSize} aria-expanded={open} aria-controls={open ? panelId : undefined} aria-haspopup="true" aria-label={triggerLabel} testId={triggerTestId} onClick={() => setOpen((value) => !value)}>
        {trigger}
      </Button>
      {open ? (
        <div ref={panelRef} id={panelId} popover="manual" className={`floating ${panelClass}`} role="group" aria-label={panelLabel ?? triggerLabel} data-testid={testId}>
          <CloseContext.Provider value={() => { setOpen(false); buttonRef.current?.focus(); }}>{children}</CloseContext.Provider>
        </div>
      ) : null}
    </div>
  );
}
