// OWN-D67 (UI-036): the "Choose a date" button beside a date field and the month grid it opens. Typing stays the way in (the UI-035 grammar);
// a day chosen here is written into the field as `M/D/YY` (OWN-D92: the year last), exactly as if it had been typed, and the keyboard goes back to the field.
// Nothing is saved by a choice. Keys in the grid: arrows by a day or a week, Home and End to the week's Sunday and Saturday, PageUp and
// PageDown by a month (with Shift by a year), Enter or Space chooses, Esc closes and returns to the button. Today is the server's today.
// The grid is a modal dialog placed under the button (the APG date picker dialog): while it is open the rest of the page is inert, so nothing
// under it can be pressed by mistake, and it is never clipped by a table or by the entry dialog it was opened from. A press outside closes it.
// A holiday (OWN-D99) looks like a weekend day and says its name on hover. Not built: the freeze tint of UI-036 (the page reads no calendar windows).
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { dayTitle } from '../../dates.ts';
import { dateFieldText } from './fieldParse.ts';
import { WEEKDAY_HEADS, calendarDate, calendarMove, dayName, monthTitle, monthWeeks, nextWorkingDay, stepMonth } from './calendar.ts';

export const CHOOSE_A_DATE = 'Choose a date';

interface Props {
  /** `project-edit-startdate`: the button is `<testId>-calendar`, the grid's panel `<testId>-calendar-panel`, a day `<testId>-calendar-day-<date>`. */
  testId: string;
  /** The server's today. */
  today: string;
  /** The day the field reads as now (`YYYY-MM-DD`); anything that is not a day opens the grid on today. */
  value: unknown;
  /** The field may be empty: the footer offers Clear. */
  clearable: boolean;
  /** The field is off: so is the button. */
  disabled?: boolean | undefined;
  /** Writes the text into the field (at once: an Enter that follows saves the chosen day). */
  onPick: (text: string) => void;
  /** Puts the keyboard in the field, once the grid is gone. */
  focusField: () => void;
}

export function DatePicker({ testId, today, value, clearable, disabled, onPick, focusField }: Props) {
  const tid = (suffix: string): string => (suffix === '' ? `${testId}-calendar` : `${testId}-calendar-${suffix}`); // the caller's `testId` follows the pattern (UI-062)
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(today);
  const [place, setPlace] = useState<{ x: number; y: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDialogElement>(null);
  const grid = useRef<HTMLTableElement>(null);
  const moveFocus = useRef(false);
  const titleId = useId();
  const selected = calendarDate(value);

  const show = () => {
    setActive(selected ?? today);
    setPlace(null);
    moveFocus.current = true;
    setOpen(true);
  };
  // what follows the close runs once the dialog is gone: while it is open the button and the field are inert and cannot take the keyboard
  const afterClose = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (open) return;
    afterClose.current?.();
    afterClose.current = null;
  }, [open]);
  const close = () => {
    afterClose.current = () => button.current?.focus();
    setOpen(false);
  };
  /** `date`: the day chosen, or '' for Clear. */
  const pick = (date: string) => {
    onPick(dateFieldText(date));
    afterClose.current = focusField;
    setOpen(false);
  };
  const go = (date: string) => {
    moveFocus.current = true;
    setActive(date);
  };

  // the keyboard follows the active day (on open, after a key, after a month button pressed from the grid)
  useEffect(() => {
    if (!open || !moveFocus.current) return;
    moveFocus.current = false;
    grid.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
  }, [open, active]);

  // shown as a modal dialog under the button, moved to stay inside the window (above the button when there is no room below); it follows
  // its field when the page scrolls or the window is resized
  useLayoutEffect(() => {
    if (!open) return undefined;
    const settle = () => {
      const dialog = panel.current;
      if (!dialog || !button.current) return;
      if (!dialog.open) dialog.showModal();
      const anchor = button.current.getBoundingClientRect();
      const box = dialog.getBoundingClientRect();
      const width = document.documentElement.clientWidth;
      const height = document.documentElement.clientHeight;
      const below = anchor.bottom + 4;
      const x = Math.round(Math.max(8, Math.min(anchor.left, width - box.width - 8)));
      const y = Math.round(below + box.height + 8 <= height ? below : Math.max(8, anchor.top - 4 - box.height));
      setPlace((now) => (now !== null && now.x === x && now.y === y ? now : { x, y }));
    };
    settle();
    window.addEventListener('scroll', settle, true);
    window.addEventListener('resize', settle);
    return () => { window.removeEventListener('scroll', settle, true); window.removeEventListener('resize', settle); };
  }, [open]);

  const onGridKey = (event: KeyboardEvent<HTMLTableElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      pick(active);
      return;
    }
    const next = calendarMove(active, event.key, event.shiftKey);
    if (next === null) return;
    event.preventDefault();
    go(next);
  };

  return (
    <span className="entry-cal">
      <button
        ref={button}
        type="button"
        className="btn btn-sm entry-cal-button"
        aria-label={CHOOSE_A_DATE}
        title={CHOOSE_A_DATE}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        data-testid={tid('')}
        onClick={() => (open ? close() : show())}
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
          <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
          <path d="M3.5 10h17M8 3v3.5M16 3v3.5" />
        </svg>
      </button>
      {open ? (
        <dialog
          ref={panel}
          aria-label={CHOOSE_A_DATE}
          className="entry-cal-panel"
          style={place === null ? undefined : { ['--entry-cal-x' as string]: `${place.x}px`, ['--entry-cal-y' as string]: `${place.y}px` }}
          data-testid={tid('panel')}
          onCancel={(event) => { event.preventDefault(); event.stopPropagation(); close(); }} // Esc closes the grid only, never the dialog or the field under it
          onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation(); }}
          onClick={(event) => { if (event.target === event.currentTarget) close(); }} // a press outside the grid (the backdrop)
        >
          <div className="entry-cal-box">
          <div className="entry-cal-head">
            <button type="button" className="btn btn-sm btn-ghost" aria-label="Previous month" data-testid={tid('prev')} onClick={() => setActive(stepMonth(active, -1))}><span aria-hidden="true">‹</span></button>
            <span id={titleId} className="entry-cal-title" aria-live="polite" data-testid={tid('month')}>{monthTitle(active)}</span>
            <button type="button" className="btn btn-sm btn-ghost" aria-label="Next month" data-testid={tid('next')} onClick={() => setActive(stepMonth(active, 1))}><span aria-hidden="true">›</span></button>
          </div>
          <table ref={grid} role="grid" aria-labelledby={titleId} className="entry-cal-grid" data-testid={tid('grid')} onKeyDown={onGridKey}>
            <thead>
              <tr>{WEEKDAY_HEADS.map((head) => <th key={head.long} scope="col" abbr={head.long}>{head.short}</th>)}</tr>
            </thead>
            <tbody>
              {monthWeeks(active).map((week, index) => (
                <tr key={`${active.slice(0, 7)}-${index}`}>
                  {week.map((cell, at) => (cell === null ? <td key={`blank-${at}`} /> : (
                    <td
                      key={cell.date}
                      tabIndex={cell.date === active ? 0 : -1}
                      aria-selected={cell.date === selected}
                      aria-current={cell.date === today ? 'date' : undefined}
                      aria-label={dayName(cell.date)}
                      title={cell.holiday === null ? undefined : dayTitle(cell.date)}
                      className={`entry-cal-day${cell.weekend || cell.holiday !== null ? ' entry-cal-weekend' : ''}${cell.date === today ? ' entry-cal-today' : ''}`}
                      data-testid={tid(`day-${cell.date}`)}
                      onClick={() => pick(cell.date)}
                    >
                      {cell.day}
                    </td>
                  )))}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="entry-cal-foot">
            <button type="button" className="btn btn-sm btn-ghost" data-testid={tid('today')} onClick={() => pick(today)}>Today</button>
            <button type="button" className="btn btn-sm btn-ghost" data-testid={tid('nextworkingday')} onClick={() => pick(nextWorkingDay(today))}>Next working day</button>
            {clearable ? <button type="button" className="btn btn-sm btn-ghost" data-testid={tid('clear')} onClick={() => pick('')}>Clear</button> : null}
          </div>
          </div>
        </dialog>
      ) : null}
    </span>
  );
}
