// P6a: the Gantt (UI-052, UI-230..234, UI-248). A `role="grid"` of rows inside one scroll container: the header row and the
// label column are sticky, only the rows near the viewport are in the DOM (UI-233), bars and marks are links to the project
// page. OWN-D125: Enter on a focused milestone or deadline mark asks the page for its action menu (`MarkMenu`, drawn beside the chart);
// the chart itself holds no handle and no input. OWN-D142: a bar has a hover card (`Bar`), and a writer's rows have the People control, whose panel is
// drawn beside the chart too (`PeoplePanel`). R3-DRAG (OWN-D143): a writer drags a project bar, or moves it with the keyboard, to another start date; the chart
// only says where the bar was put (`onMove`), and the strip that asks before anything is saved (`MoveStrip`) is drawn beside it.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, FocusEvent as ReactFocusEvent, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, RefObject, UIEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { dayNumber, addDays } from '@pp/engine';
import { Chip, Tooltip } from '../../components/index.ts';
import { dayTitle, weekdayDate } from '../../dates.ts';
import { isShortcut } from '../../components/shortcuts.ts';
import { useFloating } from '../../components/useFloating.ts';
import { useTargetTitles } from './queries.ts';
import { goalSeries } from '../../styles/tokens.ts';
import { projectRowHref } from '../project/project.ts';
import {
  GHOST_HEIGHT, HEADER_HEIGHT, LABEL_VAR, PX_PER_DAY, ROW_HEIGHT, SUB_HEIGHT, ZOOMS,
  bandName, barGeometry, barName, buildHeader, chartRange, deadlineName, idleName, idleSpan, inRange, labelWidth, layoutRows, milestoneName, onScrollbar, openingPosition, positionFromState, scrollTopFor, stateWithPosition, todayName, topRow, trackWidth,
  visibleSlice, waitGeometry, waitName, xOf,
} from './gantt.ts';
import type { BodyRow, InfoContext, NameContext, Roadmap, RoadmapProject, Zoom } from './gantt.ts';
import type { OpenMark } from './MarkMenu.tsx';
import type { MarkRef } from './markEntry.ts';
import { Bar } from './Bar.tsx';
import { cardContent, peopleCount } from './barCard.ts';
import { DRAG_THRESHOLD_PX, KEY_WEEK, canMove, movedGeometry, snapStart, stepStart } from './barMove.ts';
import type { BarMove } from './barMove.ts';

/** OWN-D19: where a milestone diamond or deadline flag goes, said in its accessible name. */
const ROW_LINK_HINT = 'opens its row on the project page';

export const EDGE_PX = 240;
/** UC-37: the place in the chart is written to the history entry this long after the last scroll (one write per gesture, not one per frame). */
const SAVE_DELAY_MS = 150;
/** UC-44: on the scroller while a background drag is in progress: no text selection, the closed hand everywhere (roadmap.css). */
const DRAGGING_CLASS = 'gantt-dragging';
/** The bar is 26 px high and starts 17 px below the top of its row (roadmap.css `.gantt-bar`). */
const BAR_BOTTOM = 43;

export interface ScrollTarget { date: string; nonce: number }

export interface ChartProps {
  data: Roadmap;
  zoom: Zoom;
  expanded: ReadonlySet<string>;
  onToggle: (key: string) => void;
  filtersActive: boolean;
  info: InfoContext;
  names: NameContext;
  /** Goal id -> position in `goals.sortOrder` order (UI-032). */
  goalOrder: ReadonlyMap<string, number>;
  scrollerRef: RefObject<HTMLDivElement | null>;
  /** The scroll position reached an edge of the loaded range (UI-231). */
  onEdge: (side: 'left' | 'right') => void;
  loadingSide: 'left' | 'right' | null;
  scrollTarget: ScrollTarget | null;
  /** Ctrl/Cmd + wheel and the `+`/`-` keys step the zoom (UI-230). */
  onZoom: (zoom: Zoom) => void;
  height: number;
  /** OWN-D125: the mark whose action menu is open. */
  menuFor: MarkRef | null;
  onMark: (mark: OpenMark) => void;
  /** OWN-D142: opens the People panel of a project; not given to a reader who may not write, and then no row has the control. */
  onPeople?: ((project: RoadmapProject, trigger: HTMLElement) => void) | undefined;
  /** R3-DRAG: the bar being moved; `atServer` draws it where the server has it (a refused move). */
  move: BarMove | null;
  atServer: boolean;
  /** Where a bar was put; null puts it back. Not given to a reader who may not write, nor while a move is being saved: then no bar can be moved. */
  onMove?: ((move: BarMove | null) => void) | undefined;
}

const px = (value: number): CSSProperties => ({ left: value });

function goalLabel(project: RoadmapProject, goals: ReadonlyMap<string, string>): string {
  const names = project.goalIds.map((id) => goals.get(id)).filter((name): name is string => Boolean(name));
  return names.length > 0 ? names.join(', ') : 'No goal';
}

function peopleLabel(project: RoadmapProject): string {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const person of project.people) {
    if (person.allocationPercent === null || person.kind === 'stakeholder' || seen.has(person.personId)) continue;
    seen.add(person.personId);
    names.push(person.name);
  }
  return names.join(', ');
}

/**
 * A calendar window (a freeze, a cycle, a holiday) behind the rows, with its name shown on hover and focus. OWN-D83: the name is a floating label at the top of
 * the part of the window that is on screen; drawn inside the band it lay under the bars, the marks and the name column.
 */
function Band({ event, left, width, scroller }: { event: Roadmap['events'][number]; left: number; width: number; scroller: RefObject<HTMLDivElement | null> }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const band = useRef<HTMLSpanElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const open = hovered || focused;
  useFloating(open, label, () => {
    const own = band.current?.getBoundingClientRect();
    const chart = scroller.current?.getBoundingClientRect();
    if (!own || !chart) return null;
    const from = Math.max(own.left, chart.left + labelWidth(scroller.current));
    const top = Math.max(own.top, chart.top + HEADER_HEIGHT);
    return from >= Math.min(own.right, chart.right) ? null : { left: from + 4, right: from + 4, top, bottom: top };
  });
  return (
    <span
      ref={band}
      role="img"
      tabIndex={0}
      className={`gantt-band gantt-band-${event.kind}`}
      style={{ left, width }}
      aria-label={bandName(event)}
      data-name={event.name}
      title={bandName(event)}
      data-testid={`roadmap-band-${event.id}`}
      data-start={event.start}
      data-end={event.finish}
      data-state={event.kind}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={(e) => setFocused(e.currentTarget.matches(':focus-visible'))}
      onBlur={() => setFocused(false)}
    >
      {open ? <span ref={label} popover="manual" className="floating tip-text gantt-band-label" aria-hidden="true" data-testid={`roadmap-band-label-${event.id}`}>{event.name}</span> : null}
    </span>
  );
}

/** The new start date beside the bar while it is dragged or moved with the keyboard: the date alone, what it changes is asked on release (OWN-D123). */
function MoveLabel({ projectKey, to, scroller }: { projectKey: string; to: string; scroller: RefObject<HTMLDivElement | null> }) {
  const label = useRef<HTMLSpanElement>(null);
  useFloating(true, label, () => {
    const chart = scroller.current?.getBoundingClientRect();
    const bar = scroller.current?.querySelector(`[data-testid="roadmap-bar-${projectKey}"]`)?.getBoundingClientRect();
    if (!chart || !bar) return null;
    const left = Math.min(Math.max(bar.left, chart.left + labelWidth(scroller.current)), chart.right);
    return { left, right: left, top: bar.top, bottom: bar.bottom };
  }, { side: 'above' });
  return <span ref={label} popover="manual" className="floating tip-text gantt-move-label" aria-hidden="true" data-testid="roadmap-move-label">Start {weekdayDate(to)}</span>;
}

/** A press on a bar that can move. `day` is the place on the timeline that was pressed, in days, so months that load or a scroll meanwhile change nothing. */
interface BarDrag { project: RoadmapProject; day: number; base: string; x: number; y: number; last: number; to: string; phase: 'pressed' | 'dragging' | 'dropped' }

/** UI-247: the places of a row the arrow keys go between: its name, its bar, then its marks from left to right. */
function placesOf(row: Element): HTMLElement[] {
  const marks = Array.from(row.querySelectorAll<HTMLElement>('a.gantt-flag, a.gantt-ms')).sort((a, b) => (a.dataset.date ?? '').localeCompare(b.dataset.date ?? ''));
  return [...Array.from(row.querySelectorAll<HTMLElement>('.gantt-toggle, a.gantt-bar')), ...marks];
}
function projectRowBeside(row: Element, down: boolean): Element | null {
  let next = down ? row.nextElementSibling : row.previousElementSibling;
  while (next && !next.querySelector('a.gantt-bar')) next = down ? next.nextElementSibling : next.previousElementSibling;
  return next;
}

export function Chart({ data, zoom, expanded, onToggle, filtersActive, info, names, goalOrder, scrollerRef, onEdge, loadingSide, scrollTarget, onZoom, height, menuFor, onMark, onPeople, move, atServer, onMove }: ChartProps) {
  const navigate = useNavigate();
  const range = useMemo(() => chartRange(data.months), [data.months]);
  const total = trackWidth(range, zoom);
  const pxPerDay = PX_PER_DAY[zoom];
  const header = useMemo(() => buildHeader(data.months, range, zoom), [data.months, range, zoom]);
  const layout = useMemo(() => layoutRows({ rows: data.rows, expanded, range, info, filtersActive }), [data.rows, expanded, range, info, filtersActive]);

  // UC-37: where the chart opens: the place kept in this history entry (Back, reload), or today when the entry holds none (a fresh visit).
  // Read once, when the chart first has data; the scroll effects below start from it.
  const [opening] = useState(() => openingPosition(positionFromState(window.history.state), data.today, range, zoom));
  const [viewport, setViewport] = useState(() => ({ top: scrollTopFor(opening, layout), height }));
  const slice = visibleSlice(layout, viewport.top - HEADER_HEIGHT, viewport.height);
  const rendered = layout.rows.slice(slice.start, slice.end);
  const first = rendered[0];
  const last = rendered[rendered.length - 1];

  const targetIds = useMemo(() => {
    const ids: string[] = [];
    for (const row of rendered) if (row.kind === 'project') for (const ghost of row.ghosts) if (ghost.projectId && !ids.includes(ghost.projectId)) ids.push(ghost.projectId);
    return ids;
  }, [rendered]);
  const targetTitles = useTargetTitles(targetIds);

  // ---- scroll bookkeeping: window, edges, and keeping the date at the left edge when the range or the zoom changes ----
  const anchor = useRef<string>(opening.date);
  /** The part of a day the left edge sits past `anchor`, so that a restored position is exact and not rounded down to a day. */
  const anchorPart = useRef(opening.part);
  const ignore = useRef(false);
  const lastScrollLeft = useRef(0);
  /** A background drag in progress: where the pointer was last seen and the scroll position that goes with it. */
  const drag = useRef<{ x: number; last: number; left: number } | null>(null);
  /** OWN-D81: a press that began in the name column and is still down: the horizontal position it keeps. */
  const held = useRef<{ left: number; stop: AbortController } | null>(null);
  const keepAnchor = (el: HTMLDivElement) => {
    const days = el.scrollLeft / pxPerDay;
    anchor.current = addDays(range.startDate, Math.floor(days));
    anchorPart.current = days - Math.floor(days);
  };

  const quiet = (apply: () => void) => {
    ignore.current = true;
    apply();
    requestAnimationFrame(() => { ignore.current = false; });
  };

  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    quiet(() => { el.scrollLeft = Math.max(0, Math.round((dayNumber(anchor.current) - dayNumber(range.startDate) + anchorPart.current) * pxPerDay)); });
    lastScrollLeft.current = el.scrollLeft;
    // Months loaded on the left move every pixel position. A drag in progress is re-based on the new position: measured from
    // the old one, the next pointer move would throw the view back to the left edge, load again, and run to the earliest date.
    // A drag in progress starts again from here: the scroll position that goes with where the pointer is NOW. Re-basing the position alone left the
    // press point in place, so the next move took the whole distance dragged so far a second time (found by the e2e drag test, OWN-D61-AC-02).
    if (drag.current) drag.current = { x: drag.current.last, last: drag.current.last, left: el.scrollLeft };
    if (held.current) held.current.left = el.scrollLeft; // OWN-D81: months that arrive during the press move the pixels, not the dates
    // `anchor` is read, not tracked: this runs when the loaded range or the scale changes.
  }, [range.startDate, zoom]);

  // UC-37: the top row of the opening position, once (the horizontal part is the anchor the effect above scrolls to).
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const top = scrollTopFor(opening, layout);
    if (top > 0) el.scrollTop = top;
    // the rows drawn follow where the chart really is (a chart shorter than the stored place stops above it, and sends no scroll event)
    setViewport((current) => (current.top === el.scrollTop ? current : { ...current, top: el.scrollTop }));
    // once, on mount: `opening` never changes and a later layout must not pull the view back
  }, []);

  // UC-37: the place in the chart (left-edge date, top row) is kept in the history entry, so Back and a reload return to it. It is written a
  // moment after the last scroll, and again after the router has replaced the entry (a pan, a zoom, an expanded row: its replace drops the
  // member). The router's own members of `history.state` are kept. Nothing is written once the address is another page's.
  const location = useLocation();
  const path = useRef(window.location.pathname);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const save = useRef<() => void>(() => undefined);
  useEffect(() => {
    save.current = () => {
      const el = scrollerRef.current;
      if (!el || window.location.pathname !== path.current) return;
      try {
        window.history.replaceState(stateWithPosition(window.history.state, { date: anchor.current, part: anchorPart.current, ...topRow(layout, el.scrollTop) }), '');
      } catch {
        // a browser that limits history writes refuses one now and then: the next scroll writes again
      }
    };
  });
  const scheduleSave = () => {
    if (saveTimer.current !== null) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => { saveTimer.current = null; save.current(); }, SAVE_DELAY_MS);
  };
  /** A write that is still waiting is made now: a press on a bar may leave the page before the timer runs. */
  const flushSave = () => {
    if (saveTimer.current === null) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = null;
    save.current();
  };
  useEffect(() => {
    scheduleSave();
  }, [location.key]);
  useEffect(() => () => { if (saveTimer.current !== null) clearTimeout(saveTimer.current); }, []);

  // A scroll target is consumed once, when its date is in the loaded range; a pan that needed more months waits for them.
  const consumed = useRef(0);
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || !scrollTarget || consumed.current === scrollTarget.nonce || !inRange(scrollTarget.date, range)) return;
    consumed.current = scrollTarget.nonce;
    quiet(() => { el.scrollLeft = Math.max(0, xOf(scrollTarget.date, range, zoom) - 24); });
    lastScrollLeft.current = el.scrollLeft;
    if (held.current) held.current.left = el.scrollLeft;
    keepAnchor(el);
  }, [scrollTarget?.nonce, range.startDate, range.endDate]);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return undefined;
    const measure = () => setViewport((current) => (current.height === el.clientHeight ? current : { ...current, height: el.clientHeight }));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [scrollerRef]);

  // ---- R3-DRAG: a project bar is moved to another start date ----
  const barDrag = useRef<BarDrag | null>(null);
  /** A release after a drag also makes a click on what is under it: that click opens nothing. */
  const swallowClick = useRef(false);
  /** The place on the timeline under the pointer, in days. */
  const dayUnder = (el: HTMLDivElement, clientX: number): number => dayNumber(range.startDate) + (el.scrollLeft + clientX - el.getBoundingClientRect().left - el.clientLeft - labelWidth(el)) / pxPerDay;
  const moveBarTo = (held: BarDrag, el: HTMLDivElement) => {
    const to = snapStart(held.base, dayUnder(el, held.last) - held.day);
    if (held.phase === 'dragging' && to === held.to) return;
    held.phase = 'dragging';
    held.to = to;
    onMove?.({ project: held.project, to, phase: 'drag', by: 'pointer' });
  };
  const dropBar = (el: HTMLElement, keep: boolean) => {
    const held = barDrag.current;
    if (!held) return;
    barDrag.current = null;
    el.classList.remove(DRAGGING_CLASS);
    if (held.phase === 'pressed') return; // a click: the link's own
    swallowClick.current = true;
    setTimeout(() => { swallowClick.current = false; }, 0); // the click of this release comes before
    if (held.phase === 'dragging') onMove?.(keep && held.to !== held.project.schedule.start ? { project: held.project, to: held.to, phase: 'confirm', by: 'pointer' } : null);
  };

  // Esc puts the bar back: during a drag before anything else gets the key, wherever the keyboard is; in move mode after an open menu has had it
  const moving = move !== null && move.phase !== 'confirm' ? move.phase : null;
  const putBack = useRef<() => void>(() => undefined);
  useEffect(() => { putBack.current = () => { if (barDrag.current) barDrag.current.phase = 'dropped'; onMove?.(null); }; });
  useEffect(() => {
    if (moving === null) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isShortcut('move.cancel', event)) return;
      event.preventDefault();
      event.stopPropagation();
      putBack.current();
    };
    document.addEventListener('keydown', onKey, moving === 'drag');
    return () => document.removeEventListener('keydown', onKey, moving === 'drag');
  }, [moving]);

  // the start of a bar moved with the keyboard stays on screen, and its months are loaded
  const keyDate = move?.phase === 'keys' ? move.to : null;
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || keyDate === null) return;
    const width = el.clientWidth - labelWidth(el);
    const x = xOf(keyDate, range, zoom);
    if (width > 0 && (x < el.scrollLeft || x + pxPerDay > el.scrollLeft + width)) el.scrollLeft = Math.max(0, x - width / 2);
    if (!inRange(keyDate, range)) onEdge(keyDate < range.startDate ? 'left' : 'right');
  }, [keyDate, range.startDate, range.endDate, zoom]);

  const onBarKey = (event: ReactKeyboardEvent<HTMLAnchorElement>, project: RoadmapProject) => {
    if (move?.phase === 'keys' && move.project.key === project.key) {
      const steps = isShortcut('move.day', event) ? 1 : isShortcut('move.week', event) ? KEY_WEEK : 0;
      const review = isShortcut('move.review', event);
      if (steps === 0 && !review) return;
      event.preventDefault();
      event.stopPropagation();
      if (steps > 0) onMove?.({ ...move, to: stepStart(move.to, event.key === 'ArrowLeft' ? -steps : steps) });
      else if (!event.repeat) onMove?.(move.to === move.project.schedule.start ? null : { ...move, phase: 'confirm' });
    } else if (isShortcut('roadmap.move', event)) {
      event.preventDefault();
      if (!event.repeat) onMove?.({ project, to: project.schedule.start, phase: 'keys', by: 'keys' });
    }
  };

  // UI-247: in a row the arrow keys move the keyboard; on the chart itself they scroll it, as the browser does
  const moveFocus = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const row = event.target instanceof Element && event.target !== event.currentTarget ? event.target.closest('.gantt-row') : null;
    const places = row ? placesOf(row) : [];
    const beside = isShortcut('roadmap.marks', event);
    if (!row || places.length === 0 || (!beside && !isShortcut('roadmap.rows', event))) return;
    event.preventDefault();
    const at = places.findIndex((place) => place === event.target);
    const inName = (event.target as Element).closest('.gantt-label') !== null;
    if (beside) {
      // from another control of the name, or a shaded stretch of the bar: as from the name, or the bar
      const from = at >= 0 ? at : inName ? 0 : 1;
      places[event.key === 'ArrowRight' ? from + 1 : Math.max(from - 1, 0)]?.focus();
      return;
    }
    const next = projectRowBeside(row, event.key === 'ArrowDown');
    if (next) placesOf(next)[inName ? 0 : 1]?.focus();
  };

  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    const el = event.currentTarget;
    if (barDrag.current?.phase === 'dragging') moveBarTo(barDrag.current, el); // scrolled under a pointer that holds a bar
    setViewport((current) => (current.top === el.scrollTop ? current : { ...current, top: el.scrollTop }));
    scheduleSave(); // UC-37
    if (held.current) { // OWN-D81: the browser scrolls to follow a text selection; the rows may move, the dates do not
      if (el.scrollLeft !== held.current.left) el.scrollLeft = held.current.left;
      lastScrollLeft.current = el.scrollLeft;
      return;
    }
    if (ignore.current) { lastScrollLeft.current = el.scrollLeft; return; }
    keepAnchor(el);
    const movedRight = el.scrollLeft > lastScrollLeft.current;
    const movedLeft = el.scrollLeft < lastScrollLeft.current;
    lastScrollLeft.current = el.scrollLeft;
    if (movedRight && el.scrollWidth - el.clientWidth - el.scrollLeft < EDGE_PX) onEdge('right');
    else if (movedLeft && el.scrollLeft < EDGE_PX) onEdge('left');
  };


  // UI-230: Ctrl/Cmd + wheel zooms around the cursor's date; `+` and `-` zoom around today when it is on screen, else the middle.
  const lastStep = useRef(0);
  const stepZoom = (direction: 1 | -1, clientX: number | null) => {
    const el = scrollerRef.current;
    const next = ZOOMS[ZOOMS.indexOf(zoom) + (direction === 1 ? -1 : 1)];
    if (!el || !next) return;
    const rect = el.getBoundingClientRect();
    const names = labelWidth(el);
    const todayView = inRange(data.today, range) ? xOf(data.today, range, zoom) - el.scrollLeft : -1;
    const viewX = clientX !== null ? Math.max(clientX - rect.left - names, 0) : todayView >= 0 && todayView <= rect.width - names ? todayView : (rect.width - names) / 2;
    const dayOffset = (el.scrollLeft + viewX) / pxPerDay;
    const left = Math.max(dayOffset * PX_PER_DAY[next] - viewX, 0);
    anchor.current = addDays(range.startDate, Math.floor(left / PX_PER_DAY[next]));
    anchorPart.current = left / PX_PER_DAY[next] - Math.floor(left / PX_PER_DAY[next]);
    onZoom(next);
  };
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return undefined;
    const onWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault(); // a pinch arrives as ctrl + wheel; the browser's own page zoom must not run
      if (event.timeStamp - lastStep.current < 200) return;
      lastStep.current = event.timeStamp;
      stepZoom(event.deltaY < 0 ? 1 : -1, event.clientX);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });

  // OWN-D81: a drag that starts in the name column selects text (or drags the link), and the browser then scrolls the chart to follow the pointer: at once,
  // because the column lies inside the scroll padding, and without end past the chart's edge. Until the button is up the timeline keeps its place.
  const holdTimeline = (el: HTMLDivElement) => {
    held.current?.stop.abort();
    const hold = { left: el.scrollLeft, stop: new AbortController() };
    held.current = hold;
    let dragging = false; // a link or a selected text is being dragged: the pointer is cancelled at its start, and the drag has its own end
    const release = () => {
      hold.stop.abort();
      if (held.current !== hold) return;
      el.scrollLeft = hold.left;
      requestAnimationFrame(() => { if (held.current === hold) held.current = null; }); // after the scroll event of the browser's last step
    };
    const on = { signal: hold.stop.signal, capture: true };
    window.addEventListener('dragstart', () => { dragging = true; }, on);
    window.addEventListener('dragend', release, on);
    window.addEventListener('pointerup', release, on);
    window.addEventListener('pointercancel', () => { if (!dragging) release(); }, on);
    window.addEventListener('pointermove', (event) => { if ((event.buttons & 1) === 0) release(); }, on); // released where no pointerup reached the page
  };
  useEffect(() => () => held.current?.stop.abort(), []);

  // Drag the empty chart background or the date header to pan (UI-231): marks, labels and links keep their own behaviour.
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const el = event.currentTarget;
    flushSave(); // UC-37: a press on a bar or a mark opens another page; the place is in the history entry before it does
    if (event.button !== 0) return;
    if (target.closest('.gantt-label')) { holdTimeline(el); return; } // OWN-D81: the name column, its header cell included, never pans
    if (event.pointerType === 'touch') return;
    const pressed = target.closest<HTMLElement>('[data-movable]')?.dataset.movable;
    if (pressed !== undefined && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      const row = data.rows.find((one) => one.type === 'project' && one.project.key === pressed);
      if (row?.type !== 'project') return;
      const base = move?.project.key === pressed && !atServer ? move.to : row.project.schedule.start; // a bar that waits for Move is dragged on from where it is
      barDrag.current = { project: row.project, day: dayUnder(el, event.clientX), base, x: event.clientX, y: event.clientY, last: event.clientX, to: base, phase: 'pressed' };
      return;
    }
    if (target.closest('a, button')) return;
    // A press on the chart's own scrollbar is the browser's drag, not a pan: both at once pull the view opposite ways.
    const box = el.getBoundingClientRect();
    if (onScrollbar({ x: event.clientX - box.left - el.clientLeft, y: event.clientY - box.top - el.clientTop }, { width: el.clientWidth, height: el.clientHeight })) return;
    drag.current = { x: event.clientX, last: event.clientX, left: el.scrollLeft };
    el.classList.add(DRAGGING_CLASS); // UC-44: no text is selected while the chart is dragged
    el.setPointerCapture(event.pointerId);
  };
  const endDrag = (el: HTMLElement) => {
    drag.current = null;
    el.classList.remove(DRAGGING_CLASS);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const held = barDrag.current;
    if (held) {
      if ((event.buttons & 1) === 0) { dropBar(event.currentTarget, false); return; } // released where no pointerup reached the chart
      held.last = event.clientX;
      if (held.phase === 'dropped' || (held.phase === 'pressed' && Math.hypot(event.clientX - held.x, event.clientY - held.y) <= DRAG_THRESHOLD_PX)) return;
      if (held.phase === 'pressed') { // not at the press: a captured pointer would take the click from the link
        event.currentTarget.setPointerCapture(event.pointerId);
        event.currentTarget.classList.add(DRAGGING_CLASS);
      }
      moveBarTo(held, event.currentTarget);
      return;
    }
    if (!drag.current) return;
    // A button released where no pointerup reached the chart must not leave the view following the mouse.
    if ((event.buttons & 1) === 0) { endDrag(event.currentTarget); return; }
    const el = event.currentTarget;
    drag.current.last = event.clientX;
    const wanted = drag.current.left - (event.clientX - drag.current.x);
    el.scrollLeft = wanted;
    // Stopped by an edge: re-base, so the distance dragged past the edge is not paid back later as a jump.
    if (Math.abs(el.scrollLeft - wanted) > 1) drag.current = { x: event.clientX, last: event.clientX, left: el.scrollLeft };
  };
  const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const held = barDrag.current;
    if (held) {
      held.last = event.clientX;
      if (held.phase === 'dragging') held.to = snapStart(held.base, dayUnder(event.currentTarget, held.last) - held.day);
      dropBar(event.currentTarget, event.type === 'pointerup');
      return;
    }
    if (!drag.current) return;
    endDrag(event.currentTarget);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  // The label column is stuck to the left edge, inside the scroll padding that keeps a focused bar clear of it. A browser that
  // brings a focused label "into view" can never get it out of that padding, so it scrolls the timeline left instead. Focus in
  // the label column or the header therefore keeps the horizontal position (the vertical scroll to an off-screen row stays).
  const onFocus = (event: ReactFocusEvent<HTMLDivElement>) => {
    const el = event.currentTarget;
    if (!(event.target as HTMLElement).closest('[role="rowheader"], [role="columnheader"]')) return;
    const left = lastScrollLeft.current;
    const restore = () => { if (el.scrollLeft !== left) quiet(() => { el.scrollLeft = left; }); };
    restore();
    requestAnimationFrame(restore);
  };

  // OWN-D125: Enter on a mark opens its menu. A click, and Enter with Ctrl, Cmd or Shift (a new tab or window), stay the link's own (OWN-D19).
  const markMenu = (mark: MarkRef) => ({
    'aria-haspopup': 'menu',
    'aria-expanded': menuFor?.kind === mark.kind && menuFor.id === mark.id,
    onKeyDown: (event: ReactKeyboardEvent<HTMLAnchorElement>) => {
      if (!isShortcut('roadmap.markMenu', event)) return;
      event.preventDefault();
      if (!event.repeat) onMark({ ...mark, element: event.currentTarget });
    },
  } as const);

  const gridWidth = `calc(${LABEL_VAR} + ${total}px)`;
  const bodyHeight = layout.height;

  const renderGroup = (row: Extract<BodyRow, { kind: 'group' }>, style: CSSProperties) => (
    <div key={`g-${row.key}`} role="row" aria-rowindex={row.index + 2} className="gantt-row gantt-row-group" style={style} data-testid={`roadmap-row-group-${row.key}`}>
      <div role="rowheader" className="gantt-label gantt-label-group">
        <span className="gantt-group-name">{row.name}</span> <span className="muted">({row.projectCount})</span>
      </div>
      <div role="gridcell" className="gantt-track" style={{ width: total }} />
    </div>
  );

  const renderProject = (row: Extract<BodyRow, { kind: 'project' }>, style: CSSProperties) => {
    const project = row.project;
    const key = project.key;
    const own = move?.project.key === key ? move : null;
    const moved = own !== null && !atServer && own.to !== project.schedule.start ? own.to : null;
    const home = barGeometry(project, range, zoom);
    const geometry = moved === null ? home : movedGeometry(project, moved, range, zoom);
    const movable = onMove !== undefined && home.sliver === null && canMove(project);
    const series = goalSeries(project.goalIds[0] !== undefined ? (goalOrder.get(project.goalIds[0]) ?? null) : null);
    const barStyle: CSSProperties = {
      left: geometry.left,
      width: geometry.width,
      ['--gantt-bar' as string]: series.colorVar,
      ['--gantt-bar-ink' as string]: series.inkVar,
    };
    const classes = ['gantt-bar'];
    if (project.type === 'event') classes.push('gantt-bar-event');
    if (geometry.unscheduled) classes.push('gantt-hatch');
    if (series.pattern) classes.push('gantt-pattern');
    if (geometry.sliver) classes.push('gantt-bar-dim');
    if (moved !== null) classes.push('gantt-bar-moved');
    const barRight = geometry.left + geometry.width;
    const noteOnLeft = barRight > total - 260;
    const people = peopleLabel(project);
    const goals = goalLabel(project, names.goals);
    const sub = row.subs;
    return (
      <div key={`p-${key}`} role="row" aria-rowindex={row.index + 2} className={`gantt-row${row.expanded ? ' gantt-row-open' : ''}`} style={style} data-testid={`roadmap-row-${key}`} data-expanded={row.expanded}>
        <div role="rowheader" className={project.groupId ? 'gantt-label gantt-label-member' : 'gantt-label'}>
          <div className="gantt-label-head">
            <button
              type="button"
              className="gantt-toggle"
              aria-expanded={row.expanded}
              data-testid={`roadmap-label-${key}`}
              title={project.displayName}
              onClick={() => onToggle(key)}
              onKeyDown={(event) => {
                if (isShortcut('roadmap.openProject', event)) { event.preventDefault(); void navigate(`/projects/${key}`); }
              }}
            >
              <span className="gantt-chevron" aria-hidden="true">{row.expanded ? '▾' : '▸'}</span>
              <span className="gantt-title">{project.displayName}</span>
            </button>
            {project.type === 'event' ? <Chip testId={`roadmap-chip-event-${key}`}>Event</Chip> : null}
            <Link to={`/projects/${key}`} className="gantt-open" aria-label={`Open ${project.displayName}`} title="Open the project page" data-testid={`roadmap-open-${key}`}><span aria-hidden="true">↗</span></Link>
            {onPeople ? <button type="button" className="gantt-people" aria-haspopup="dialog" aria-label={`${peopleCount(project)} on ${project.displayName}`} title="Edit the people on the project" data-testid={`roadmap-people-${key}`} onClick={(event) => onPeople(project, event.currentTarget)}>{peopleCount(project)}</button> : null}
          </div>
          <div className="gantt-sub muted" title={[goals, people].filter(Boolean).join(' · ')}>
            <span className="gantt-dot" aria-hidden="true" style={{ ['--gantt-bar' as string]: series.colorVar }} />
            <span>{goals}</span>{people ? <span>· {people}</span> : null}
          </div>
          {row.expanded ? (
            <ul className="gantt-info" data-testid={`roadmap-info-${key}`} aria-label={`${project.displayName} details`}>
              {row.info.map((line, i) => <li key={i} title={line}>{line}</li>)}
            </ul>
          ) : null}
          {row.ghosts.map((ghost) => (
            <div key={ghost.dependencyId} className="gantt-ghost" style={{ height: GHOST_HEIGHT }}>
              <Chip testId={`roadmap-chip-ghost-${ghost.dependencyId}`} variant="info" title={ghost.kind === 'restricted' ? 'This dependency points at a restricted project' : 'This dependency points at a project the filters hide'}>
                {ghost.kind === 'restricted' ? '→ Restricted project' : `→ ${targetTitles.get(ghost.projectId ?? '') ?? 'Another project'} is hidden by filters`}
              </Chip>
            </div>
          ))}
        </div>
        <div role="gridcell" className="gantt-track" style={{ width: total }}>
          <Bar
            projectKey={key}
            says={() => cardContent(project, { ...info, today: data.today })}
            scroller={scrollerRef}
            moving={own !== null}
            onLeave={() => { if (own?.phase === 'keys') onMove?.(null); }}
            to={`/projects/${key}`}
            {...(movable ? { 'data-movable': key, draggable: false, 'aria-keyshortcuts': 'M', onKeyDown: (event: ReactKeyboardEvent<HTMLAnchorElement>) => onBarKey(event, project) } : {})}
            data-moved-to={moved ?? undefined}
            data-shortcuts={own?.phase === 'keys' ? 'move' : undefined}
            className={classes.join(' ')}
            style={barStyle}
            aria-label={barName(project, geometry, names)}
            data-start={project.schedule.start}
            data-end={geometry.beyondHorizon ? undefined : (project.schedule.finish ?? project.schedule.start)}
            data-state={project.schedule.state}
            data-type={project.type}
          >
            {geometry.startsBeforeWindow ? <span className="gantt-glyph gantt-glyph-left" aria-hidden="true">◀</span> : null}
            {geometry.beyondHorizon ? <span className="gantt-glyph gantt-glyph-right" aria-hidden="true">▶</span> : null}
            {geometry.endsAfterWindow ? <span className="gantt-glyph gantt-glyph-right" aria-hidden="true">▷</span> : null}
          </Bar>
          {/* a bar that was moved leaves its shaded stretches: where they go is the server's to say */}
          {geometry.sliver === null && moved === null ? (() => {
            // OWN-D39: the stretch after the work is done carries no load and is shaded like a wait
            const idle = idleSpan(project);
            const span = idle === null ? null : waitGeometry(idle, range, zoom);
            if (idle === null || span === null) return null;
            return (
              <span
                role="img"
                tabIndex={0}
                className="gantt-wait gantt-idle"
                style={{ left: span.left, width: span.width, ['--gantt-bar' as string]: series.colorVar }}
                aria-label={idleName(idle)}
                title={idleName(idle)}
                data-testid={`roadmap-idle-${key}`}
                data-start={idle.firstDay}
                data-end={idle.endDate}
              />
            );
          })() : null}
          {geometry.sliver === null && moved === null ? project.waits.map((wait) => {
            const span = waitGeometry(wait, range, zoom);
            if (span === null) return null;
            return (
              <span
                key={wait.id}
                role="img"
                tabIndex={0}
                className="gantt-wait"
                style={{ left: span.left, width: span.width, ['--gantt-bar' as string]: series.colorVar }}
                aria-label={waitName(wait)}
                title={waitName(wait)}
                data-testid={`roadmap-wait-${wait.id}`}
                data-start={wait.firstDay}
                data-end={wait.endDate}
              />
            );
          }) : null}
          {geometry.note && !geometry.sliver ? (
            <span className="gantt-note" data-testid={`roadmap-note-${key}`} style={noteOnLeft ? { right: total - geometry.left + 8 } : { left: barRight + 8 }}>{geometry.note}</span>
          ) : null}
          {project.deadlines.filter((d) => inRange(d.date, range)).map((deadline) => (
            <Link
              key={deadline.id}
              to={projectRowHref(key, 'deadline', deadline.id)}
              className={`gantt-flag gantt-flag-${deadline.type ?? 'none'}`}
              style={px(xOf(deadline.date, range, zoom) + pxPerDay / 2 - 12)}
              aria-label={`${deadlineName(deadline)}, ${ROW_LINK_HINT}`}
              title={deadline.type === null ? `${deadlineName(deadline)} (Deadline type not set)` : deadlineName(deadline)}
              data-testid={`roadmap-deadline-${deadline.id}`}
              data-date={deadline.date}
              data-state={deadline.status}
              data-type={deadline.type ?? 'none'}
              {...markMenu({ kind: 'deadline', id: deadline.id })}
            >
              <span className="gantt-flag-line" aria-hidden="true" />
              <span className="gantt-flag-glyph" aria-hidden="true">{deadline.type === 'hard' ? '⚑' : '⚐'}</span>
            </Link>
          ))}
          {sub.map((entry, i) => {
            const top = ROW_HEIGHT + i * SUB_HEIGHT;
            if (entry.kind === 'milestone') {
              const m = entry.milestone;
              const { date, calculated } = entry;
              const cx = xOf(date, range, zoom) + pxPerDay / 2;
              return (
                <div key={`m-${m.id}`} className="gantt-subline" style={{ top, height: SUB_HEIGHT }}>
                  <span className="gantt-stem" aria-hidden="true" style={{ left: cx, top: BAR_BOTTOM - top, height: top - BAR_BOTTOM + SUB_HEIGHT / 2 }} />
                  <Link
                    to={projectRowHref(key, 'milestone', m.id)}
                    className={`gantt-ms gantt-ms-${m.state}${calculated ? ' gantt-ms-calculated' : ''}`}
                    style={{ left: cx - 12 }}
                    aria-label={`${milestoneName(m, names)}, ${ROW_LINK_HINT}`}
                    title={milestoneName(m, names)}
                    data-testid={`roadmap-milestone-${m.id}`}
                    data-date={date}
                    data-state={m.state}
                    data-calculated={calculated ? true : undefined}
                    {...markMenu({ kind: 'milestone', id: m.id })}
                  >
                    <span className="gantt-diamond" aria-hidden="true" />
                    {m.state === 'open' ? null : <span className="gantt-ms-glyph" aria-hidden="true">{m.state === 'late' ? '!' : '✓'}</span>}
                  </Link>
                  <span className="gantt-ms-label" style={{ left: cx + 14 }}>{calculated ? <Tooltip text="Calculated"><span data-testid={`roadmap-milestone-label-${m.id}`}>{m.number}. {m.name}</span></Tooltip> : <>{m.number}. {m.name}</>}</span>
                </div>
              );
            }
            return (
              <div key="outside" className="gantt-subline" style={{ top, height: SUB_HEIGHT }}>
                <span className="gantt-subtext" data-testid={`roadmap-outside-${key}`}>
                  {entry.count} {entry.count === 1 ? 'milestone' : 'milestones'} outside this range. <Link to={`/projects/${key}`}>Open the project page</Link>
                </span>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div
      ref={scrollerRef}
      className="gantt-scroll"
      role="region"
      aria-label="Roadmap chart"
      tabIndex={0}
      data-testid="roadmap-chart"
      data-shortcuts="roadmap"
      data-zoom={zoom}
      data-from={range.startDate}
      data-to={range.endDate}
      style={{ height }}
      onScroll={onScroll}
      onKeyDown={(event) => {
        if (isShortcut('roadmap.zoomIn', event)) stepZoom(1, null);
        else if (isShortcut('roadmap.zoomOut', event)) stepZoom(-1, null);
        else moveFocus(event);
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onLostPointerCapture={(event) => { endDrag(event.currentTarget); dropBar(event.currentTarget, false); }}
      onClickCapture={(event) => { if (!swallowClick.current) return; swallowClick.current = false; event.preventDefault(); event.stopPropagation(); }}
      onFocus={onFocus}
    >
      <div className="gantt-content" style={{ width: gridWidth }}>
        <div role="grid" aria-label="Roadmap" aria-rowcount={layout.rows.length + 1} aria-colcount={2} className="gantt-grid" data-testid="roadmap-grid" style={{ width: gridWidth }}>
          <div role="row" aria-rowindex={1} className="gantt-row gantt-header" style={{ height: HEADER_HEIGHT }} data-testid="roadmap-header">
            <div role="columnheader" className="gantt-label gantt-corner">Project</div>
            <div role="columnheader" aria-label="Timeline" className="gantt-track gantt-head-track" style={{ width: total }}>
              <div className="gantt-tier">
                {header.top.map((cell) => (
                  <span key={cell.key} className={cell.key.startsWith('w-') ? 'gantt-cell gantt-cell-week' : 'gantt-cell'} style={{ left: cell.left, width: cell.width }} data-testid={cell.ym ? `roadmap-month-${cell.ym}` : undefined} title={cell.label}>{cell.label}</span>
                ))}
              </div>
              <div className="gantt-tier gantt-tier-bottom">
                {header.bottom.map((cell) => <span key={cell.key} className={cell.day ? 'gantt-cell gantt-cell-small gantt-cell-day' : 'gantt-cell gantt-cell-small'} style={{ left: cell.left, width: cell.width }} title={cell.day ? dayTitle(cell.key) : undefined}>{cell.label}</span>)}
              </div>
              {inRange(data.today, range) ? <span className="gantt-today-tab" style={px(xOf(data.today, range, zoom) + pxPerDay / 2)} data-testid="roadmap-today-tab">Today</span> : null}
            </div>
          </div>
          {rendered.map((row, i) => {
            const style: CSSProperties = { height: row.height, width: gridWidth };
            if (row === first) style.marginTop = row.top;
            if (row === last && i === rendered.length - 1) style.marginBottom = Math.max(bodyHeight - (row.top + row.height), 0);
            return row.kind === 'group' ? renderGroup(row, style) : renderProject(row, style);
          })}
        </div>
        <div className="gantt-overlay" style={{ left: LABEL_VAR, top: HEADER_HEIGHT, width: total, height: bodyHeight }} role="group" aria-label="Calendar windows and today">
          {data.events.filter((event) => dayNumber(event.finish) >= dayNumber(range.startDate) && dayNumber(event.start) <= dayNumber(range.endDate)).map((event) => {
            const from = Math.max(xOf(event.start, range, zoom), 0);
            const to = Math.min(xOf(event.finish, range, zoom) + pxPerDay, total);
            return (
              <Band key={event.id} event={event} left={from} width={Math.max(to - from, 3)} scroller={scrollerRef} />
            );
          })}
          {inRange(data.today, range) ? <span role="img" className="gantt-today" style={px(xOf(data.today, range, zoom) + pxPerDay / 2)} aria-label={todayName(data.today)} data-testid="roadmap-today" data-date={data.today} /> : null}
          {loadingSide ? <span className={`gantt-skeleton gantt-skeleton-${loadingSide}`} aria-hidden="true" data-testid={`roadmap-skeleton-${loadingSide}`} /> : null}
        </div>
      </div>
      {move !== null && move.phase !== 'confirm' ? <MoveLabel projectKey={move.project.key} to={move.to} scroller={scrollerRef} /> : null}
    </div>
  );
}
