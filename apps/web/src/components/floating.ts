// OWN-D83: where a floating panel (a menu, a popover, a tooltip) goes, from the box of its control and its own size. Pure logic; `useFloating` applies it.
export interface Box { left: number; top: number; right: number; bottom: number }
export interface Placement {
  /** `start`: the left edges line up; `end`: the right edges do. */
  align?: 'start' | 'end';
  /** The side that is tried first; the other one is taken when only it has room. */
  side?: 'below' | 'above';
  /** Pixels between the control and the panel. */
  gap?: number;
}
export interface Place { left: number; top: number; /** Set when neither side has room for the whole panel: it then scrolls inside this height. */ maxHeight: number | null }

/** The panel stays this far from the edges of the window (base.css `.floating` takes both sides off its widest width). */
export const EDGE = 8;

export function placeFloating(anchor: Box, panel: { width: number; height: number }, view: { width: number; height: number }, { align = 'start', side = 'below', gap = 4 }: Placement = {}): Place {
  const wanted = align === 'start' ? anchor.left : anchor.right - panel.width;
  const left = Math.max(EDGE, Math.min(wanted, view.width - panel.width - EDGE));
  const room = { below: view.height - EDGE - (anchor.bottom + gap), above: anchor.top - gap - EDGE };
  const other = side === 'below' ? 'above' : 'below';
  const fits = panel.height <= room[side] ? side : panel.height <= room[other] ? other : null;
  const chosen = fits ?? (room[other] > room[side] ? other : side);
  const height = fits === null ? Math.max(0, Math.min(panel.height, room[chosen])) : panel.height;
  return {
    left: Math.round(left),
    top: Math.round(chosen === 'below' ? anchor.bottom + gap : anchor.top - gap - height),
    maxHeight: fits === null ? Math.floor(height) : null,
  };
}
