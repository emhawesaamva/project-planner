// UI-110..112 (Read class): the global filter bar. State is the URL query; the text filter debounces 200 ms and replaces
// the history entry (UI-111) and keeps focus because the input is never remounted; other changes push an entry so Back
// restores the previous filter (UI-110). Active filters are removable chips with Clear all and a polite result count.
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocation, useSearchParams } from 'react-router';
import { Button } from './Button.tsx';
import { Chip } from './Chip.tsx';
import { dirtyEdits } from './entry/dirty.ts';
import { NOT_A_CREDENTIAL } from './notACredential.ts';
import { Popover } from './Popover.tsx';
import { labelOf } from './labels.ts';
import { DEFAULT_LIFECYCLE, NONE, activeChips, clearFilters, filterButtonText, hasCustomLifecycle, parseFilters, personOptions, resultCountText, toggleValue, withFilters, withoutText } from './filters.ts';
import type { FilterKind, FilterState } from './filters.ts';
import { useGoalOptions, useGroupOptions, usePeopleOptions } from '../api/queries.ts';

/** `offered` false: listed only while it is chosen (`personOptions`). */
export interface Option { value: string; label: string; offered?: boolean }

const TITLES: Record<Exclude<FilterKind, 'q'>, string> = { goal: 'Goal', person: 'Person', group: 'Group', lifecycle: 'Lifecycle' };

/** An option that is not offered loses its row with its filter: the keyboard moves on to the first other one, or to the button of the menu. */
function leaveRow(option: Option, box: HTMLInputElement): void {
  if (option.offered !== false || document.activeElement !== box) return;
  const other = [...box.closest('fieldset')?.querySelectorAll('input') ?? []].find((input) => input !== box);
  (other ?? box.closest('.popover')?.querySelector('button'))?.focus();
}

export interface FilterBarProps {
  /** The filters this view can use (the Dependencies view adds its own Type outside this bar). Others in the URL show disabled. */
  kinds?: readonly FilterKind[];
  /** "12 of 24 projects" is announced politely when given. */
  result?: { shown: number; total: number; noun: string };
  /** Lifecycle values offered: Projects adds the closed ones; plan views offer In plan only (API-095). */
  lifecycleValues?: readonly string[];
  /** Offer "No one allocated" (while `plan.summary` `gaps.noOneAssigned` is non-empty). */
  offerNoOne?: boolean;
  /**
   * OWN-D18 (the Roadmap toolbar): only the filter buttons, no text box, no chips, no result count. Each button shows how many
   * values are chosen ("Goal (2)", filled style, and the count in its accessible name), and one Clear button (`clearTestId`)
   * appears while any filter is on. A `q` in the URL is ignored. `trailing` is placed after the buttons.
   */
  compact?: boolean;
  clearTestId?: string;
  trailing?: ReactNode;
}

export function FilterBar({ kinds = ['goal', 'person', 'group', 'lifecycle', 'q'], result, lifecycleValues = DEFAULT_LIFECYCLE, offerNoOne = false, compact = false, clearTestId = 'filter-button-clear', trailing }: FilterBarProps) {
  const [params, setParams] = useSearchParams();
  const parsed = parseFilters(params);
  const state = compact ? withoutText(parsed) : parsed;
  const goals = useGoalOptions();
  const people = usePeopleOptions();
  const groups = useGroupOptions();

  const options: Record<Exclude<FilterKind, 'q'>, Option[]> = {
    goal: [...(goals.data ?? []).filter((g) => !g.archived).map((g) => ({ value: g.id, label: g.name })), { value: NONE, label: 'No goal' }],
    person: [...(offerNoOne ? [{ value: NONE, label: 'No one allocated' }] : []), ...personOptions(people.data ?? [], state.person)],
    group: [...(groups.data ?? []).filter((g) => !g.archived).map((g) => ({ value: g.id, label: g.name })), { value: NONE, label: 'No group' }],
    lifecycle: lifecycleValues.map((value) => ({ value, label: labelOf('lifecycle', value) })),
  };
  const labelFor = (kind: Exclude<FilterKind, 'q'>, value: string) => options[kind].find((o) => o.value === value)?.label ?? value;

  // Additive (R1PR-D2, R1P6A-D8 / QA-STAB-D7): every write starts from the live URL, never from the params of the render that made this closure.
  const live = () => new URLSearchParams(window.location.search);
  const update = (patch: Partial<FilterState>, replace = false) => setParams(withFilters(live(), patch), { replace });

  const toggle = (kind: Exclude<FilterKind, 'q'>, selected: string[], option: Option) => update({ [kind]: toggleValue(selected, option.value) });

  const supported = (kind: FilterKind) => kinds.includes(kind) && !(compact && kind === 'q');
  const chips = activeChips(state);
  const lifecycleSelected = hasCustomLifecycle(state) ? state.lifecycle : [...DEFAULT_LIFECYCLE];

  if (compact) {
    return (
      <div role="search" aria-label="Filters" className="filterbar filterbar-compact" data-testid="filter-bar">
        {chips.length > 0 ? <Button size="sm" variant="ghost" testId={clearTestId} onClick={() => setParams(clearFilters(live()))}>Clear</Button> : null}
        {(['goal', 'person', 'group', 'lifecycle'] as const).filter(supported).map((kind) => {
          const count = kind === 'lifecycle' ? (hasCustomLifecycle(state) ? state.lifecycle.length : 0) : state[kind].length;
          const selected = kind === 'lifecycle' ? lifecycleSelected : state[kind];
          const label = filterButtonText(TITLES[kind], count);
          return (
            <Popover key={kind} align="end" trigger={label.text} triggerLabel={label.name} triggerVariant={count > 0 ? 'primary' : 'secondary'} triggerSize="sm" triggerTestId={`filter-button-${kind}`} testId={`filter-menu-${kind}`} panelLabel={`${TITLES[kind]} filter`}>
              <fieldset className="menu-group">
                <legend>{TITLES[kind]}</legend>
                {options[kind].map((option) => (
                  <label key={option.value} className="menu-row">
                    <input type="checkbox" data-testid={`filter-option-${kind}-${option.value}`} checked={selected.includes(option.value)} onChange={(event) => { leaveRow(option, event.currentTarget); toggle(kind, selected, option); }} />
                    <span>{option.label}</span>
                  </label>
                ))}
              </fieldset>
            </Popover>
          );
        })}
        {trailing}
      </div>
    );
  }

  const menus = (['goal', 'person', 'group', 'lifecycle'] as const).filter(supported).map((kind): FilterMenu => {
    const selected = kind === 'lifecycle' ? lifecycleSelected : state[kind];
    return {
      key: kind, title: TITLES[kind], options: options[kind], selected,
      count: kind === 'lifecycle' ? (hasCustomLifecycle(state) ? state.lifecycle.length : 0) : state[kind].length,
      onToggle: (option) => toggle(kind, selected, option),
    };
  });
  return (
    <FilterFields
      menus={menus}
      textLabel={supported('q') ? 'Text in the brief' : null}
      result={result}
      onClear={() => setParams(clearFilters(live()))}
      chips={chips.map((chip) => ({
        key: chip.key,
        text: chip.kind === 'q' ? `Text: ${chip.value}` : `${TITLES[chip.kind]}: ${labelFor(chip.kind, chip.value)}`,
        usable: supported(chip.kind),
        onRemove: () => { if (chip.kind === 'q') update({ q: '' }); else update({ [chip.kind]: (chip.kind === 'lifecycle' ? state.lifecycle : state[chip.kind]).filter((value) => value !== chip.value) }); },
      }))}
    />
  );
}

/** One menu of the bar. `count`: how many are chosen, on its button. */
export interface FilterMenu { key: string; title: string; options: readonly Option[]; selected: readonly string[]; count: number; onToggle: (option: Option) => void }
export interface FilterFieldsProps {
  menus: readonly FilterMenu[];
  /** The name of the text box, whose text is `q` in the URL; null: no text box. */
  textLabel: string | null;
  /** The filters that are on. `usable` false: this view does not use it. */
  chips: readonly { key: string; text: string; usable?: boolean; onRemove: () => void }[];
  onClear: () => void;
  result: FilterBarProps['result'];
}

/** What every filter bar draws: the menus, the text box, Clear all, the chips and the count. Owner 2026-12-30: Team has filters of its own, which are not those of the projects. */
export function FilterFields({ menus, textLabel, chips, onClear, result }: FilterFieldsProps) {
  const [params, setParams] = useSearchParams();
  const { q } = parseFilters(params);
  const live = () => new URLSearchParams(window.location.search);

  // The text filter: local value, debounced into the URL; follows the URL when Back, Clear all or a chip changes it.
  const { key: visit, pathname } = useLocation();
  const [text, setText] = useState(q);
  const typed = useRef(q); // the box as it is now, also for a move that comes after this render
  const pushed = useRef(q); // what the box and the URL last agreed on
  const write = (value: string) => {
    typed.current = value;
    setText(value);
  };
  const follow = (q: string) => {
    pushed.current = q;
    write(q);
  };
  // OWN-D173: at every move, and against the live URL: two moves in a row (the text, then Clear all) may be drawn as one, in which `q` never changed
  const agree = () => {
    const now = parseFilters(live()).q;
    if (now !== pushed.current) follow(now);
  };
  useEffect(agree, [visit]);
  // OWN-D173: also when the field is left: a form opened and changed before the wait is over would take the late move for leaving the page, and ask about its edit.
  // Never while the pointer is down: the chips would move the page under it and the click would be lost. It follows the click, unless that left the page.
  const pressed = useRef(false);
  const waiting = useRef(false);
  const refused = useRef<string | null>(null); // the text of a move that an unsaved edit holds: it is asked about once, and counts as soon as that edit is finished (owner 2026-12-30)
  const push = () => {
    const next = typed.current.trim();
    if (next === pushed.current) return;
    waiting.current = pressed.current;
    if (pressed.current || (next === refused.current && dirtyEdits.any())) return;
    if (!dirtyEdits.moveHeld()) setParams(withFilters(live(), { q: next }), { replace: true }); // a link that waits for an answer keeps its turn
    pushed.current = parseFilters(live()).q;
    refused.current = next === pushed.current ? null : next;
  };
  useEffect(() => {
    let after: ReturnType<typeof setTimeout> | undefined;
    let finished: ReturnType<typeof setTimeout> | undefined;
    // Owner 2026-12-30: the text an edit held counts once the edit is saved or dropped, with no need to leave the box again. After what finished it (a link may
    // leave the page), and never under a field that is being typed in: a value that is for a moment what it was before is no finished edit.
    const free = () => {
      clearTimeout(finished);
      if (refused.current === null || dirtyEdits.any()) return;
      finished = setTimeout(() => {
        const at = document.activeElement;
        if (dirtyEdits.any() || window.location.pathname !== pathname || (at?.id !== 'filter-q' && at?.matches('input, select, textarea'))) return;
        push();
      }, 0);
    };
    const unsubscribe = dirtyEdits.subscribe(free);
    window.addEventListener('focusout', free);
    const down = (event: PointerEvent) => { if (event.button === 0) pressed.current = true; };
    const follows = () => {
      clearTimeout(after);
      if (!waiting.current || pressed.current) return;
      waiting.current = false;
      if (window.location.pathname === pathname) push();
    };
    const up = () => {
      pressed.current = false;
      if (waiting.current) after = setTimeout(follows, 0); // a release that is no click
    };
    // a menu may keep the release to itself, and so may another window (`blur`); WebKit ends a drag with `dragend` alone
    const ends = ['pointerup', 'pointercancel', 'contextmenu', 'dragend'] as const;
    // and when no end was told at all (released outside the window): a pointer that moves with no button down, or a key, says it is over
    const moved = (event: PointerEvent) => { if (pressed.current && event.buttons === 0) up(); };
    const key = (event: KeyboardEvent) => { if (pressed.current && !event.repeat) up(); };
    window.addEventListener('pointerdown', down, true);
    for (const end of ends) window.addEventListener(end, up, true);
    window.addEventListener('pointermove', moved, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('click', follows); // in the click itself, after what it does: a form it opened cannot have been changed yet
    window.addEventListener('popstate', agree); // Back to what is still drawn is no new visit
    window.addEventListener('blur', up); // not on the way down: that is every field that is left
    return () => {
      clearTimeout(after);
      clearTimeout(finished);
      unsubscribe();
      window.removeEventListener('focusout', free);
      window.removeEventListener('pointerdown', down, true);
      for (const end of ends) window.removeEventListener(end, up, true);
      window.removeEventListener('pointermove', moved, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('click', follows);
      window.removeEventListener('popstate', agree);
      window.removeEventListener('blur', up);
    };
  }, [pathname]);
  useEffect(() => {
    if (text.trim() === pushed.current) return undefined;
    const timer = setTimeout(push, 200);
    return () => clearTimeout(timer);
    // `update` closes over the current params through setParams' updater, so it is stable for this purpose.
  }, [text]);
  // what was typed and is not in the URL yet goes too; a move that is held (an edit that is not saved) leaves the box as the URL has it
  const followUrl = () => follow(parseFilters(live()).q);

  return (
    <div role="search" aria-label="Filters" data-testid="filter-bar">
      <div className="filterbar">
        {menus.map(({ key: kind, title, options, selected, count, onToggle }) => (
          <Popover key={kind} trigger={count > 0 ? `${title} (${count})` : title} triggerLabel={`${title} filter`} triggerTestId={`filter-button-${kind}`} testId={`filter-menu-${kind}`} panelLabel={`${title} filter`}>
            <fieldset className="menu-group">
              <legend>{title}</legend>
              {options.map((option) => (
                <label key={option.value} className="menu-row">
                  <input
                    type="checkbox"
                    data-testid={`filter-option-${kind}-${option.value}`}
                    checked={selected.includes(option.value)}
                    onChange={(event) => { leaveRow(option, event.currentTarget); onToggle(option); }}
                  />
                  <span>{option.label}</span>
                </label>
              ))}
            </fieldset>
          </Popover>
        ))}
        {textLabel === null ? null : (
          <div className="field">
            <label htmlFor="filter-q" className="sr-only">{textLabel}</label>
            <input {...NOT_A_CREDENTIAL} id="filter-q" type="search" data-testid="filter-input-q" placeholder={textLabel} value={text} onChange={(event) => write(event.target.value)} onBlur={push} />
          </div>
        )}
        {chips.length > 0 ? <Button variant="ghost" testId="filter-button-clear" onClick={() => { onClear(); followUrl(); }}>Clear all</Button> : null}
      </div>
      {chips.length > 0 ? (
        <div className="filterbar-chips">
          {chips.map(({ key: chip, text: words, usable = true, onRemove }) => (
            <Chip
              key={chip}
              testId={`filter-chip-${chip}`}
              title={usable ? undefined : 'This view does not use this filter'}
              removeLabel={words}
              onRemove={() => { onRemove(); if (chip === 'q') followUrl(); }}
            >
              {usable ? words : `${words} (not used here)`}
            </Chip>
          ))}
        </div>
      ) : null}
      <p className="muted" role="status" aria-live="polite" data-testid="filter-count">
        {result ? resultCountText(result.shown, result.total, result.noun) : ''}
      </p>
    </div>
  );
}
