// R3-WHATIF: the What-if start of one project. The grammar, the read-back, the weekend and holiday warning with its fix, and the calendar are those of the
// Start editor on the project page (`fieldSpec`, OWN-D67, OWN-D70, OWN-D99); only what Enter does differs: the day goes into the draft, nothing is saved.
import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Button, Chip } from '../../components/index.ts';
import { NOT_A_CREDENTIAL } from '../../components/notACredential.ts';
import { DatePicker } from '../../components/entry/DatePicker.tsx';
import { FIX_KEYS, FIX_KEYS_SHOWN, dateFieldText, isFixKey, warningSpoken } from '../../components/entry/fieldParse.ts';
import { formatDate } from '../../dates.ts';
import { fieldSpec } from '../project/projectFields.ts';
import type { FieldContext } from '../project/projectFields.ts';
import { valuesOf } from '../projects/cells.tsx';
import type { ProjectRow } from '../projects/projects.ts';
import { whatIfDraft } from './draft.ts';

export const EMPTY_START = 'Enter a date, or use Reset to go back to the current start.';

interface Props {
  row: ProjectRow;
  /** The what-if start; null while the project keeps its own. */
  start: string | null;
  /** The saved start is no longer the one the what-if start was chosen against. */
  conflict: boolean;
  context: FieldContext;
  disabled: boolean;
  /** Told whether the field holds text that is not in the draft. Keep it stable. */
  onUnread: (id: string, unread: boolean) => void;
}

export function StartField({ row, start, conflict, context, disabled, onUnread }: Props) {
  const id = useId();
  const testId = `whatif-start-${row.key}`;
  const input = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState<string | null>(null); // null: the field shows the draft
  const [refused, setRefused] = useState(false); // Enter or leaving the field with text that is no date
  const spec = fieldSpec('startDate', valuesOf(row), context);
  const text = typed ?? dateFieldText(start ?? row.startDate);
  const parsed = spec.parse(text);
  const usable = parsed.ok && typeof parsed.value === 'string';
  const error = typed === null || usable || (typed.trim() === '' && !refused) ? null : parsed.ok || typed.trim() === '' ? EMPTY_START : parsed.error;
  const changed = start !== null || typed !== null;
  const reading = changed && parsed.ok && parsed.value !== null ? parsed : null;
  const fix = reading?.fix;

  const unread = typed !== null;
  useEffect(() => { onUnread(row.id, unread); }, [onUnread, row.id, unread]);
  useEffect(() => () => onUnread(row.id, false), [onUnread, row.id]); // a row the filter takes away takes its text with it

  const take = (next: string) => {
    const read = spec.parse(next);
    if (read.ok && typeof read.value === 'string') {
      whatIfDraft.set(row.id, read.value, row.startDate);
      setTyped(null);
      setRefused(false);
    } else if (next.trim() === '' && start === null && row.startDate === null) setTyped(null); // it had none and gets none
    else { setTyped(next); setRefused(true); }
  };
  const back = () => { setTyped(null); setRefused(false); };
  const reset = () => { back(); whatIfDraft.drop([row.id]); input.current?.focus(); };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (fix && isFixKey(event)) { event.preventDefault(); take(fix.text); return; }
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); if (typed !== null) take(typed); }
    if (event.key === 'Escape' && typed !== null) { event.preventDefault(); back(); }
  };
  const described = [error ? `${id}-error` : null, reading ? `${id}-note` : null, conflict ? `${id}-conflict` : null].filter(Boolean).join(' ') || undefined;

  return (
    <div className="entry-edit entry-edit-short whatif-start" data-changed={start !== null ? 'true' : undefined}>
      <div className="entry-edit-row">
        <input
          {...NOT_A_CREDENTIAL}
          ref={input}
          type="text"
          aria-label={`What-if start of ${row.title}`}
          aria-invalid={error ? true : undefined}
          aria-describedby={described}
          aria-keyshortcuts={fix ? FIX_KEYS : undefined}
          data-testid={testId}
          disabled={disabled}
          value={text}
          onChange={(event) => { setTyped(event.target.value); setRefused(false); }}
          onBlur={() => { if (typed !== null) take(typed); }}
          onKeyDown={onKeyDown}
        />
        {context.today === '' ? null : <DatePicker testId={testId} today={context.today} value={parsed.ok ? parsed.value : null} clearable={false} disabled={disabled} onPick={take} focusField={() => input.current?.focus()} />}
        {changed ? <Button size="sm" disabled={disabled} aria-label={`Reset the start of ${row.title}`} testId={`whatif-reset-${row.key}`} onMouseDown={(event) => event.preventDefault()} onClick={reset}>Reset</Button> : null}
      </div>
      {reading ? (
        <p id={`${id}-note`} className="entry-line" data-testid={`whatif-note-${row.key}`}>
          <span className="muted">{reading.note}</span>
          {reading.warn ? <> <Chip variant="warn" testId={`whatif-warning-${row.key}`}>{reading.warn}</Chip></> : null}
          {fix ? <> <Button size="sm" variant="ghost" tabIndex={-1} disabled={disabled} testId={`whatif-fix-${row.key}`} onMouseDown={(event) => event.preventDefault()} onClick={() => { take(fix.text); input.current?.focus(); }}>{fix.label}</Button> <span className="muted">{FIX_KEYS_SHOWN}</span></> : null}
        </p>
      ) : null}
      <span role="status" className="sr-only">{warningSpoken(reading)}</span>
      {error ? <p id={`${id}-error`} role="alert" className="field-error" data-testid={`whatif-error-${row.key}`}>{error}</p> : null}
      {conflict ? (
        <div className="entry-conflict" data-testid={`whatif-conflict-${row.key}`}>
          <span id={`${id}-conflict`} role="alert" className="field-error">Someone changed this start since you chose yours. {row.startDate === null ? 'There is none now.' : `It is now ${formatDate(row.startDate)}.`}</span>
          <Button size="sm" disabled={disabled} aria-label={`Use the current start of ${row.title}`} testId={`whatif-use-${row.key}`} onClick={reset}>Use the current start</Button>
          <Button size="sm" disabled={disabled} aria-label={`Keep my what-if start of ${row.title}`} testId={`whatif-keep-${row.key}`} onClick={() => { if (start !== null) whatIfDraft.set(row.id, start, row.startDate); input.current?.focus(); }}>Keep my what-if start</Button>
        </div>
      ) : null}
    </div>
  );
}
