// UI 2.5 Tooltip: short text (80 characters at most) that opens on hover and on focus and closes on Esc. Rich content
// belongs to the hover card (Release 3). The wrapped control keeps `aria-describedby`, so the text reaches screen readers.
import { cloneElement, useId, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { useFloating } from './useFloating.ts';

export function Tooltip({ text, children }: { text: string; children: ReactElement<{ 'aria-describedby'?: string }> }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const wrap = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  useFloating(open, tip, () => wrap.current?.getBoundingClientRect()); // OWN-D83
  return (
    <span
      ref={wrap}
      className="tip"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) { setOpen(false); event.stopPropagation(); }
      }}
    >
      {cloneElement(children, { 'aria-describedby': id })}
      <span ref={tip} id={id} popover="manual" role="tooltip" className="floating tip-text" hidden={!open}>{text}</span>
    </span>
  );
}
