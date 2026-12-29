// R2-PAGE: the status pill menu (milestones: Upcoming, Done; tasks: Not started, In progress, Done). The pill is a button; the menu lists the
// statuses; choosing one writes at once. Keyboard: Enter or Space opens, the arrow keys move, Enter chooses, Esc closes and returns focus.
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { isShortcut } from '../shortcuts.ts';
import { useFloating } from '../useFloating.ts';
import { TextButton } from './TextButton.tsx';

export interface StatusOption<V extends string> { value: V; label: string }

interface Props<V extends string> {
  /** What the menu sets, for example "Status of task Build". */
  label: string;
  value: V;
  options: readonly StatusOption<V>[];
  onChange: (value: V) => void;
  busy?: boolean;
  testId: string;
  /** UC-44, OWN-D112: in a table cell the status can be selected by dragging across it. */
  inCell?: boolean;
  /** The pill as the read-only page draws it: the button's name is what it shows (a late milestone reads "Late by 3 days"); `label` and the status are its description. */
  children: ReactNode;
}

export function StatusMenu<V extends string>({ label, value, options, onChange, busy, testId, inCell = false, children }: Props<V>) {
  const tid = (suffix: string): string => `${testId}-${suffix}`;
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLElement | null>(null);
  const panel = useRef<HTMLSpanElement>(null);
  const current = options.find((option) => option.value === value);
  useFloating(open, panel, () => button.current?.getBoundingClientRect()); // OWN-D83: in front of the table, never cut off by its cell

  useEffect(() => {
    if (!open) return undefined;
    const items = wrap.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]');
    (Array.from(items ?? []).find((item) => item.getAttribute('aria-checked') === 'true') ?? items?.[0])?.focus();
    const onPointer = (event: PointerEvent) => { if (wrap.current && event.target instanceof Node && !wrap.current.contains(event.target)) setOpen(false); };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [open]);

  const move = (step: number) => {
    const items = Array.from(wrap.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? []);
    const at = items.findIndex((item) => item === document.activeElement);
    items[(at + step + items.length) % items.length]?.focus();
  };

  // The pill stays focusable while its write is in flight, and it can show the new status before the page has been read again. A press made meanwhile is not lost
  // (OWN-D134): the menu opens when the write is done, if the focus is still on the pill.
  const pressed = useRef(false);
  const toggle = () => { if (busy) pressed.current = true; else setOpen((shown) => !shown); };
  useEffect(() => {
    if (busy || !pressed.current) return;
    pressed.current = false;
    if (document.activeElement === button.current) setOpen(true);
  }, [busy]);
  const shared = {
    className: 'entry-status-button', 'aria-haspopup': 'menu', 'aria-expanded': open, 'aria-busy': busy ? true : undefined, 'aria-disabled': busy ? true : undefined,
    title: `${label}: ${current?.label ?? value}. Change`, 'data-testid': testId,
  } as const;

  return (
    <span
      ref={wrap}
      className="entry-status"
      onKeyDown={(event) => {
        if (!open) return;
        if (isShortcut('menu.close', event)) { event.stopPropagation(); event.preventDefault(); setOpen(false); button.current?.focus(); }
        else if (isShortcut('menu.next', event)) { event.preventDefault(); move(1); }
        else if (isShortcut('menu.previous', event)) { event.preventDefault(); move(-1); }
        else if (event.key === 'Tab') setOpen(false);
      }}
    >
      {inCell ? <TextButton ref={(el) => { button.current = el; }} {...shared} onPress={toggle}>{children}</TextButton> : <button ref={(el) => { button.current = el; }} type="button" {...shared} onClick={toggle}>{children}</button>}
      {open ? (
        <span ref={panel} popover="manual" role="menu" aria-label={label} className="floating entry-menu" data-testid={tid(`menu`)}>
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              role="menuitemradio"
              aria-checked={option.value === value}
              className="entry-menu-item"
              data-testid={tid(`option-${option.value}`)}
              onClick={() => { setOpen(false); button.current?.focus(); if (option.value !== value) onChange(option.value); }}
            >
              {option.label}
            </button>
          ))}
        </span>
      ) : null}
    </span>
  );
}
