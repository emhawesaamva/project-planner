// UI 2.5 Drawer, read-only form (UI-365): a right-side sheet, `role="dialog" aria-modal="false"` (no focus trap, the page
// stays usable), Esc closes and focus returns to the opener.
import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { Button } from './Button.tsx';

interface DrawerProps {
  open: boolean;
  title: string;
  /** Asked by Esc and Close; the owner may ask about an unsaved edit first. */
  onClose: () => void;
  children: ReactNode;
  testId?: string;
  id?: string;
  closeTestId?: string;
  /** Which record the drawer shows, as `data-…` attributes. */
  data?: Readonly<Record<`data-${string}`, string>>;
}

export function Drawer({ open, title, onClose, children, testId, id, closeTestId, data }: DrawerProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const openerRef = useRef<Element | null>(null);
  const titleId = useId();
  useEffect(() => {
    if (open) {
      openerRef.current = document.activeElement;
      headingRef.current?.focus();
      return undefined;
    }
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener instanceof HTMLElement) opener.focus();
    return undefined;
  }, [open]);
  if (!open) return null;
  return (
    <aside
      {...data}
      id={id}
      className="drawer"
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      data-testid={testId}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault(); // or the browser gives this same Esc to a question the owner opens now, and answers it
        event.stopPropagation();
        onClose();
      }}
    >
      <h2 id={titleId} ref={headingRef} tabIndex={-1}>{title}</h2>
      {children}
      <div className="state-actions"><Button testId={closeTestId} onClick={onClose}>Close</Button></div>
    </aside>
  );
}
