// OWN-D83: every menu, popover and tooltip opens in the browser's top layer (`popover="manual"`), so no table cell, scroll box, sticky header or
// stacking context can cut it off or cover it. The panel stays where it is in the document: focus order, Esc, a press outside and the roles are
// unchanged, and inside a modal `<dialog>` it shows above that dialog (a portal to the body would be under it). Give the panel the class `floating`
// and `popover="manual"`. The position is a rule of a style sheet made by script, so no element of the shell carries a `style` attribute (SEC-340, P01-AC-35).
import { useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { placeFloating } from './floating.ts';
import type { Box, Placement } from './floating.ts';

/** The positions of the panels that are open, one rule each (`[data-floating="3"]`). */
let sheet: CSSStyleSheet | null = null;
let count = 0;
function openRule(el: HTMLElement): { style: CSSStyleDeclaration; remove: () => void } {
  if (sheet === null) {
    sheet = new CSSStyleSheet();
    document.adoptedStyleSheets.push(sheet);
  }
  const own = sheet;
  count += 1;
  el.dataset.floating = String(count);
  const rule = own.cssRules[own.insertRule(`[data-floating="${count}"] {}`, own.cssRules.length)] as CSSStyleRule;
  return {
    style: rule.style,
    remove: () => {
      delete el.dataset.floating;
      own.deleteRule(Array.from(own.cssRules).indexOf(rule));
    },
  };
}

/** `anchorBox` gives the box the panel belongs to; null hides the panel (its control is not on screen). */
export function useFloating(open: boolean, panel: RefObject<HTMLElement | null>, anchorBox: () => Box | null | undefined, placement: Placement = {}): void {
  const settle = useRef<() => void>(() => undefined);
  const spot = useRef<CSSStyleDeclaration | null>(null);
  useLayoutEffect(() => {
    settle.current = () => {
      const el = panel.current;
      const style = spot.current;
      if (!el || !style) return;
      const anchor = anchorBox();
      style.visibility = anchor ? '' : 'hidden';
      if (!anchor) return;
      const height = el.offsetHeight - el.clientHeight + el.scrollHeight; // the whole panel, also while it is held to less
      const place = placeFloating(anchor, { width: el.offsetWidth, height }, { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight }, placement);
      style.left = `${place.left}px`;
      style.top = `${place.top}px`;
      style.maxHeight = place.maxHeight === null ? '' : `${place.maxHeight}px`;
    };
    if (open) settle.current(); // the page was drawn again under an open panel
  });
  useLayoutEffect(() => {
    const el = panel.current;
    if (!open || !el) return undefined;
    const rule = openRule(el);
    spot.current = rule.style;
    el.showPopover();
    settle.current();
    const follow = (event?: Event) => { if (!(event?.target instanceof Node && el.contains(event.target))) settle.current(); }; // the panel's own scrolling moves nothing
    const observer = new ResizeObserver(() => settle.current());
    observer.observe(el); // choices that arrive while it is open
    observer.observe(document.body); // a banner or a row that appears above its control
    window.addEventListener('scroll', follow, true);
    window.addEventListener('resize', follow);
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', follow, true);
      window.removeEventListener('resize', follow);
      spot.current = null;
      rule.remove();
      if (el.isConnected) el.hidePopover();
    };
  }, [open, panel]);
}
