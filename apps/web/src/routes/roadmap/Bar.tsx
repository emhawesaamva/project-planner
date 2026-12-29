// R3-COMFORT (OWN-D142, UI-718, P06-AC-13): a project bar and its hover card. The bar is the link it was; the card opens after 400 ms of hover or keyboard
// focus and holds no control. It lets the pointer through, so a click, a drag of the chart and the bars under it work as without it. It is drawn beside
// its bar, in the top layer (OWN-D83), so a row that is scrolled out of the chart takes its card with it.
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { Link } from 'react-router';
import type { LinkProps } from 'react-router';
import { useFloating } from '../../components/useFloating.ts';
import type { CardContent } from './barCard.ts';
import { HEADER_HEIGHT, labelWidth } from './gantt.ts';

export const CARD_DELAY_MS = 400;

/** OWN-D168: puts away the card that is open. One card at a time: the pointer on one bar and the keyboard on another would each open one, over the other. */
let putAway: (() => void) | null = null;

interface Props extends LinkProps {
  /** `roadmap-bar-<key>`; the card is `roadmap-card-<key>`. */
  projectKey: string;
  says: () => CardContent;
  scroller: RefObject<HTMLDivElement | null>;
  /** R3-DRAG: the bar is being moved: no card, which would say what the project is and not what is happening to it. */
  moving: boolean;
  /** The keyboard has left the bar. */
  onLeave: () => void;
  children: ReactNode;
}

export function Bar({ projectKey, says, scroller, moving, onLeave, children, ...link }: Props) {
  const bar = useRef<HTMLAnchorElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const id = useId();
  const [reason, setReason] = useState<{ hover: boolean; focus: boolean }>({ hover: false, focus: false });
  const wanted = !moving && (reason.hover || reason.focus);
  const [open, setOpen] = useState(false);
  const leave = useCallback(() => setReason({ hover: false, focus: false }), []);
  useEffect(() => {
    if (!wanted) { setOpen(false); return undefined; }
    const timer = setTimeout(() => {
      putAway?.(); // the newest card is the one that stays
      putAway = leave;
      setOpen(true);
    }, CARD_DELAY_MS);
    return () => {
      clearTimeout(timer);
      if (putAway === leave) putAway = null;
    };
  }, [wanted, leave]);
  useEffect(() => {
    if (!wanted) return undefined;
    // on the document: a bar under the pointer does not have the keyboard. Esc keeps its other meanings
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') leave(); };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [wanted, leave]);
  useFloating(open, card, () => {
    const own = bar.current?.getBoundingClientRect();
    const chart = scroller.current?.getBoundingClientRect();
    if (!own || !chart) return null;
    if (own.bottom <= chart.top + HEADER_HEIGHT || own.top >= chart.bottom) return null; // scrolled under the header or out of the chart
    // the part of the bar on screen; on a phone the name column can leave none of it, and the card then stands at the chart's edge
    const left = Math.min(Math.max(own.left, chart.left + labelWidth(scroller.current)), chart.right);
    return { left, right: Math.max(left, Math.min(own.right, chart.right)), top: own.top, bottom: own.bottom };
  });
  const said = wanted ? says() : null;
  return (
    <>
      <Link
        {...link}
        ref={bar}
        data-testid={`roadmap-bar-${projectKey}`}
        aria-describedby={said ? id : undefined}
        onPointerEnter={(event) => { if (event.pointerType !== 'touch') setReason((now) => ({ ...now, hover: true })); }}
        onPointerLeave={() => setReason((now) => ({ ...now, hover: false }))}
        onPointerDown={leave}
        onFocus={(event) => { if (event.currentTarget.matches(':focus-visible')) setReason((now) => ({ ...now, focus: true })); }}
        onBlur={() => { setReason((now) => ({ ...now, focus: false })); onLeave(); }}
      >
        {children}
      </Link>
      {said ? (
        <div ref={card} id={id} popover="manual" role="tooltip" className="floating menu-panel gantt-card" hidden={!open} data-testid={`roadmap-card-${projectKey}`}>
          <p className="gantt-card-title">{said.title}</p>
          <p className="muted">{said.status}</p>
          <dl>
            {said.facts.map((fact) => (
              <div key={fact.key} data-testid={`roadmap-card-${projectKey}-${fact.key}`}><dt>{fact.label}</dt>{fact.values.map((value, i) => <dd key={i}>{value}</dd>)}</div>
            ))}
          </dl>
        </div>
      ) : null}
    </>
  );
}
