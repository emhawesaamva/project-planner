// OWN-D132 (OWN-D124): the capacity of one person over time, edited from Team and from a row of Workload: rows of a date, a percentage and a note. The
// person is read when the dialog opens, and what is saved is compared with, and sent for, that version: a change made meanwhile is said, never passed
// over (OWN-D126). While it is open the server's preview (OWN-D123) says which End dates and load figures move; `onPreview` hands the load to the table behind.
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { FocusEvent, FormEvent } from 'react';
import { Button, Dialog, ErrorState, LoadingState } from '../../components/index.ts';
import { CutLine, DatePicker, WaitingLine, conflictInDialog, entryFailure, previewText, useEntryWrite, useFormEdit } from '../../components/entry/index.ts';
import type { EntryFailure } from '../../components/entry/index.ts';
import { NOT_A_CREDENTIAL } from '../../components/notACredential.ts';
import { LIMITED_TEXT, usePreviewAnswer } from '../../components/entry/usePreview.ts';
import type { components } from '../../api/generated/schema';
import { useToday } from '../../api/queries.ts';
import { useThenReread } from '../settings/writes.ts';
import { capacityCut, capacityOperation, lineErrors, linesChanged, linesOf, loadSentence, parseFrom, rowsOf, sameRows, sortLines, viewSentences } from './capacityForm.ts';
import type { CapacityLine, CapacityRow, LineErrors, LineField, LoadImpact, LoadView } from './capacityForm.ts';
import { usePerson } from './queries.ts';
import { capacityChanges } from './team.ts';
import { replaceCapacity } from './writes.ts';
import './capacity.css';

type Person = components['schemas']['PeopleGetData'];
type Write = ReturnType<typeof useEntryWrite<'capacity'>>;
const failureOf = (error: unknown): EntryFailure<'capacity'> => conflictInDialog(entryFailure<'capacity'>(error, { noun: 'person', action: 'save', fields: ['capacity'] }), 'save');

interface Props {
  /** Null keeps the dialog closed. */
  person: { id: string; name: string } | null;
  onClose: () => void;
  /** What the table of Workload behind the dialog shows; left out on Team. */
  view?: LoadView | undefined;
  /** The load the change would give, or null while there is no answer for what is typed. Keep it stable (a state setter). */
  onPreview?: ((load: LoadImpact | null) => void) | undefined;
}

export function CapacityDialog({ person, onClose, view, onPreview }: Props) {
  const write = useEntryWrite(failureOf, onClose);
  return (
    <Dialog open={person !== null} title={person ? `Capacity of ${person.name}` : 'Capacity'} testId="dialog-capacity" onClose={write.close}>
      {person ? <CapacityBody key={person.id} id={person.id} write={write} view={view} onPreview={onPreview} /> : null}
    </Dialog>
  );
}

function CapacityBody({ id, write, view, onPreview }: { id: string; write: Write } & Pick<Props, 'view' | 'onPreview'>) {
  const read = usePerson(id);
  const today = useToday();
  const [opened, setOpened] = useState<Person | null>(null);
  // an answer kept from before may be older than the page behind: only one read now opens the form
  if (opened === null && read.isFetchedAfterMount && !read.isFetching && read.isSuccess) setOpened(read.data);
  if (opened !== null && today.data !== undefined) return <CapacityForm opened={opened} current={read.data ?? opened} today={today.data} write={write} view={view} onPreview={onPreview} />;
  const failed = read.isError ? read : today.isError ? today : null;
  return (
    <>
      {failed ? <ErrorState area="capacity" error={failed.error} onRetry={() => void failed.refetch()} /> : <LoadingState area="capacity" label="Loading the capacity" />}
      <div className="dialog-actions"><Button testId="person-button-closecapacity" onClick={write.close}>Close</Button></div>
    </>
  );
}

const FIELDS: readonly { field: LineField; label: string; placeholder?: string }[] = [{ field: 'from', label: 'From', placeholder: 'From the start' }, { field: 'percent', label: 'Capacity %' }, { field: 'note', label: 'Note', placeholder: 'Note (optional)' }];

function CapacityForm({ opened, current, today, write, view, onPreview }: { opened: Person; current: Person; today: string; write: Write } & Pick<Props, 'view' | 'onPreview'>) {
  const { pending, failure } = write;
  const thenReread = useThenReread();
  const [start] = useState(() => linesOf(opened.capacity));
  const [lines, setLines] = useState(start);
  const [asked, setAsked] = useState(false); // Save was pressed: the errors are shown, and go as each is put right
  const added = useRef(0);
  const focusOn = useRef<string | null>(null);
  const add = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const base = useId();
  const idOf = (key: string, field: LineField): string => `${base}-${key}-${field}`;
  const edit = useFormEdit(linesChanged(start, lines, opened.capacity, today), { pending, failure, onCancel: write.close });

  const errors = lineErrors(lines, today, start);
  const secret = Object.values(errors).some((line) => line.note !== undefined);
  const rows = rowsOf(lines, today, start);
  const target = write.latest(opened, [current]);
  const answer = usePreviewAnswer(rows === null || sameRows(rows, opened.capacity) ? null : capacityOperation(target, rows));
  const preview = answer.state === 'ready' && answer.data.valid ? answer.data : null;
  const load = preview?.impact?.load ?? null;
  const line = answer.state === 'failed' && answer.limited ? LIMITED_TEXT : preview === null || load === null ? '' : previewText(preview, '', [loadSentence(load), ...viewSentences(load, view)]);
  useEffect(() => {
    onPreview?.(load);
    return () => onPreview?.(null);
  }, [load, onPreview]);

  // the form arrives after the dialog has opened: the keyboard goes to its first control
  useEffect(() => { (form.current?.querySelector<HTMLElement>('input') ?? add.current)?.focus(); }, []);
  useEffect(() => {
    if (focusOn.current === null) return;
    document.getElementById(focusOn.current)?.focus();
    focusOn.current = null;
  }, [lines]);

  const change = (next: CapacityLine[]) => {
    failure?.waiting?.stop(); // P1 (OWN-D68): the refused save held the older rows
    setLines(next);
  };
  const typed = useRef(false); // since the last press
  const type = (key: string, field: LineField, text: string) => { typed.current = true; change(lines.map((row) => (row.key === key ? { ...row, [field]: text } : row))); };
  // the rows are put in date order when a row is left, never while its date is typed; the month grid of a row counts as inside it. A row left by a
  // press waits for its release: a button that moved between the two would not be clicked
  const pressed = useRef(false);
  const unsorted = useRef(false);
  const sort = useCallback(() => setLines((before) => {
    const next = sortLines(before, today);
    return JSON.stringify(next) === JSON.stringify(before) ? before : next;
  }), [today]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const release = () => {
      pressed.current = false;
      if (!unsorted.current) return;
      unsorted.current = false;
      typed.current = false;
      // after the click that follows the release; not once typing has begun in the row the press went to: a date half typed would be rewritten under the
      // keyboard (OWN-D134), and that row puts them in order when it is left
      timer = setTimeout(() => { if (!typed.current) sort(); });
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    return () => { clearTimeout(timer); window.removeEventListener('pointerup', release); window.removeEventListener('pointercancel', release); };
  }, [sort]);
  const leave = (event: FocusEvent<HTMLElement>) => {
    const row = event.currentTarget;
    if (row.contains(event.relatedTarget) || row.querySelector('dialog[open]')) return;
    if (pressed.current) unsorted.current = true; else sort();
  };

  function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || secret) return;
    setAsked(true);
    if (rows === null) {
      const first = lines.find((row) => errors[row.key]);
      const field = FIELDS.find((entry) => first && errors[first.key]?.[entry.field])?.field;
      if (first && field) document.getElementById(idOf(first.key, field))?.focus();
      return;
    }
    if (sameRows(rows, opened.capacity)) { write.close(); return; }
    void write.run('save', () => thenReread(replaceCapacity(target, rows), 'filter-options'), `Capacity of ${opened.name} saved.`, 'toast-capacity');
  }

  const theirs = failure?.conflict && Array.isArray(failure.current?.capacity) ? capacityChanges(failure.current.capacity as CapacityRow[]) : null;
  const shownErrors = (row: CapacityLine): LineErrors => Object.fromEntries(Object.entries(errors[row.key] ?? {}).filter(([field]) => asked || field === 'note'));
  return (
    <form ref={form} className="entry-form capacity-form" noValidate onSubmit={submit} onFocus={edit.onFocus} onPointerDownCapture={() => { pressed.current = true; }} data-testid="person-capacityform">
      <p className="muted entry-line">The share of a full working day this person has for project work. Each row counts from its date until the next one. 0 is not available. With no row it counts as 100%.</p>
      {failure && (failure.message || failure.fields.capacity) ? (
        <p role="alert" className="field-error entry-form-error" data-testid="person-capacityform-error">
          {[failure.message, failure.fields.capacity].filter(Boolean).join(' ')}
          {theirs ? ` Saving again replaces their rows, which are now: ${theirs.length === 0 ? 'none' : theirs.join('; ')}.` : ''}
        </p>
      ) : null}
      {failure?.waiting ? <WaitingLine seconds={failure.waiting.seconds} testId="person-capacityform-retrying" /> : null}
      <div className="capacity-rows">
        {lines.length === 0 ? <p className="muted entry-line" data-testid="person-capacityform-empty">No rows. The capacity counts as 100%.</p> : (
          <div className="capacity-head" aria-hidden="true">{FIELDS.map((entry) => <span key={entry.field}>{entry.label}</span>)}</div>
        )}
        {lines.map((row, index) => {
          const wrong = shownErrors(row);
          const from = parseFrom(row.from, today);
          const name = row.from.trim() === '' ? 'from the start' : `from ${row.from.trim()}`;
          return (
            <div key={row.key} className="capacity-row" role="group" aria-label={`Row ${index + 1}, ${name}`} data-testid={`person-capacityform-row-${index}`} onBlur={leave}>
              {FIELDS.map(({ field, label, placeholder }) => {
                const input = (
                  <input
                    {...NOT_A_CREDENTIAL}
                    key={field}
                    id={idOf(row.key, field)}
                    type="text"
                    value={row[field]}
                    placeholder={field === 'percent' && row.unset ? 'Not set' : placeholder}
                    aria-label={label}
                    aria-invalid={wrong[field] ? true : undefined}
                    aria-describedby={wrong[field] ? `${idOf(row.key, field)}-error` : undefined}
                    data-testid={`person-capacityform-${field}-${index}`}
                    onChange={(event) => type(row.key, field, event.target.value)}
                  />
                );
                return field !== 'from' ? input : (
                  <div className="entry-date-row" key={field}>
                    {input}
                    <DatePicker testId={`person-capacityform-from-${index}`} today={today} value={from.ok ? from.value : null} clearable onPick={(text) => type(row.key, 'from', text)} focusField={() => document.getElementById(idOf(row.key, 'from'))?.focus()} />
                  </div>
                );
              })}
              <Button size="sm" aria-label={`Delete row ${name}`} testId={`person-capacityform-delete-${index}`} onClick={() => { change(lines.filter((other) => other.key !== row.key)); add.current?.focus(); }}>Delete</Button>
              {FIELDS.map(({ field }) => (wrong[field] ? <p key={`${field}-error`} id={`${idOf(row.key, field)}-error`} role="alert" className="field-error capacity-error" data-testid={`person-capacityform-error-${field}-${index}`}>{wrong[field]}</p> : null))}
            </div>
          );
        })}
      </div>
      <p className="entry-line">
        <Button
          ref={add}
          size="sm"
          testId="person-capacityform-add"
          onClick={() => {
            added.current += 1;
            const key = `new${added.current}`;
            focusOn.current = idOf(key, 'from');
            setAsked(false);
            change([...lines, { key, from: '', percent: '', note: '', unset: false }]);
          }}
        >
          Add row
        </Button>
      </p>
      <CutLine text={capacityCut(lines, today, start, opened.capacity)} testId="person-capacityform-cut" />
      <p role="status" className="muted entry-line entry-preview entry-blocked" data-testid="person-capacityform-preview">{line}</p>
      <div className="dialog-actions">
        <Button testId="person-capacityform-cancel" onClick={edit.cancel} disabled={pending && failure === null}>Cancel</Button>
        <Button type="submit" variant="primary" testId="person-capacityform-save" disabled={pending || secret}>{pending ? 'Saving…' : 'Save'}</Button>
      </div>
    </form>
  );
}
