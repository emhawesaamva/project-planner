// R2-PAGE: the add / edit dialog and the delete confirmation of a project page section, after the Waits form (OWN-D26): the dialog stays open
// with the input while the server refuses; on success it closes, a toast says what happened (and carries the warning the write came back with,
// once) and every cached read is refreshed. A refusal that says the page is behind re-reads the page (UC-38).
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { FocusEvent, FormEvent, KeyboardEvent, ReactNode, RefObject } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { RetryStopped, retryRateLimited } from '../../api/rate-limit.ts';
import { refreshAfterWrite } from '../../api/writes.ts';
import type { Saved } from '../../api/writes.ts';
import { Button } from '../Button.tsx';
import { Chip } from '../Chip.tsx';
import { useDialogDismiss } from '../Dialog.tsx';
import { useUndo } from '../undo/UndoProvider.tsx';
import { NOT_A_CREDENTIAL } from '../notACredential.ts';
import { createOwnSaves } from './attempt.ts';
import { CutLine } from './CutLine.tsx';
import { holdsOf, typedCut } from './cutLine.ts';
import type { TextHolds } from './cutLine.ts';
import { DatePicker } from './DatePicker.tsx';
import { useDirtyEdit, valuesChanged, withSameDays } from './dirty.ts';
import { staleAfterRefusal } from './failure.ts';
import type { EntryFailure } from './failure.ts';
import { FIX_KEYS, FIX_KEYS_SHOWN, isFixKey, warningSpoken } from './fieldParse.ts';
import type { FieldParse } from './fieldParse.ts';
import { blockedText, failedText, shownOptions, waitingFor } from './listLoad.ts';
import type { ListLoad } from './listLoad.ts';
import { MarkdownEditor } from './MarkdownEditor.tsx';
import type { PreviewData, PreviewOp } from './preview.ts';
import { secretErrors } from './secretText.ts';
import { usePreview } from './usePreview.ts';
import { WaitingLine } from './WaitingLine.tsx';
import './entry.css';

/**
 * One write of a dialog: pending and refusal state, the toast, the re-read. `work` resolves with the write's warnings and its change set, which the toast's Undo names (R3-UNDO).
 * P1 (OWN-D68): a 429 is waited out and the write sent again; meanwhile `failure.waiting` counts down, a change to the form stops the wait
 * (the form then shows the refusal and keeps what is typed) and Cancel or Esc drops the save (a changed form asks first, and the question stops the wait: OWN-D71).
 */
export function useEntryWrite<F extends string>(failureOf: (error: unknown, action: 'save' | 'delete') => EntryFailure<F>, onDone: () => void) {
  const queryClient = useQueryClient();
  const undo = useUndo();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<EntryFailure<F> | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [waiting, setWaiting] = useState<number | null>(null);
  const attempt = useRef<AbortController | null>(null);
  const [saves] = useState(createOwnSaves);
  useEffect(() => saves.forget, [saves]); // the page was left with the dialog open
  const [behind, setBehind] = useState(false); // OWN-D126: a version conflict has been said since the dialog opened

  async function run(action: 'save' | 'delete', work: () => Promise<Saved>, done: string | (() => string), toastId?: string): Promise<void> {
    if (pending) return;
    setPending(true);
    setFailure(null);
    setError(null);
    const controller = new AbortController();
    attempt.current = controller;
    let written: Saved;
    try {
      written = await undo.during(() => retryRateLimited(() => saves.of(work), { onWait: setWaiting, signal: controller.signal }));
    } catch (thrown) {
      setWaiting(null);
      if (thrown instanceof RetryStopped && controller.signal.reason === 'close') return; // `close` has reset the dialog
      const caught = thrown instanceof RetryStopped ? thrown.refusal : thrown;
      const refusal = failureOf(caught, action);
      setFailure(refusal);
      if (refusal.conflict) setBehind(true);
      setError(caught);
      if (staleAfterRefusal(caught)) {
        try { await refreshAfterWrite(queryClient); } catch { /* a failed re-read shows its own error state on the page */ }
      }
      if (attempt.current === controller) setPending(false); // else the dialog was closed meanwhile, and may hold another write
      return;
    }
    const add = undo.saved(written, typeof done === 'string' ? done : done(), toastId); // a function: the words need the server's answer (OWN-D85)
    try {
      // P1 (OWN-D68): the page cannot be read again yet, so the row is not there: say it is saved, or it is entered a second time
      if (await refreshAfterWrite(queryClient, { untilLimited: true })) add('It is saved. The page shows the change when it can be read again.', 60_000);
    } catch { /* the write succeeded; a failed re-read shows its own error state */ }
    setPending(false);
    setFailure(null);
    setBehind(false);
    onDone();
  }
  /**
   * Closes unless a write is in flight (Esc while saving is refused, UC-38); one that only waits to be sent again is dropped. A refused write is over
   * once its refusal is shown, also while the page is read again for the next try (`pending` holds Save until then): OWN-D126.
   */
  const close = () => {
    if (pending && waiting === null && failure === null) return;
    attempt.current?.abort('close');
    saves.forget(); // OWN-D166: the same save asked for in a dialog opened later is a new one
    attempt.current = null;
    setPending(false);
    setWaiting(null);
    setFailure(null);
    setError(null);
    setBehind(false);
    onDone();
  };
  const shown: EntryFailure<F> | null = waiting === null ? failure : { message: '', fields: {}, conflict: false, current: null, waiting: { seconds: waiting, stop: () => attempt.current?.abort('edit') } };
  /**
   * OWN-D126 (UI-171): the record a write names. The one the dialog opened with, so a change made meanwhile is never passed over unseen; once the
   * conflict was said, the one the page holds now (`rows`), so the next press means "keep mine". What changed is still worked out from the opened one.
   */
  const latest = <T extends { id: string }>(opened: T, rows: readonly T[]): T => (behind ? rows.find((row) => row.id === opened.id) ?? opened : opened);
  return { pending, failure: shown, error, run, close, latest };
}

/** After a dialog closes, focus goes back to the control that opened it; when that control is gone (a deleted row), to `fallback`. */
export function useOpenerFocus(open: boolean, fallback: RefObject<HTMLElement | null>): (trigger: HTMLElement) => void {
  const opener = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) { wasOpen.current = true; return undefined; }
    if (!wasOpen.current) return undefined;
    wasOpen.current = false;
    const target = opener.current?.isConnected ? opener.current : fallback.current;
    target?.focus();
    if (target !== opener.current) return undefined;
    // the answer of the re-read may be drawn just after the dialog has closed: the control goes then, and would leave the keyboard nowhere
    const timer = setTimeout(() => { if (target?.isConnected === false && document.activeElement === document.body) fallback.current?.focus(); }, 100);
    return () => clearTimeout(timer);
  }, [open, fallback]);
  return (trigger) => { opener.current = trigger; };
}

/**
 * OWN-D67, OWN-D71: values that differ from the ones the dialog opened with are an edit that is not saved: the page asks before it is left, and
 * `cancel` (the Cancel button; Esc in the dialog around the form) asks before the form closes. A save in flight is not an edit any more: `onCancel`
 * refuses to close it (UC-38); a refused one is an edit again as soon as the refusal is shown (OWN-D126). `onFocus` goes on the `<form>`: "Keep editing" puts the keyboard back on the control that had it.
 */
export function useFormEdit(changed: boolean, { pending, failure, onCancel }: { pending: boolean; failure: EntryFailure | null; onCancel: () => void }) {
  const last = useRef<HTMLElement | null>(null);
  const cancel = useDirtyEdit((!pending || failure !== null) && changed, {
    focus: () => last.current?.focus(),
    discard: onCancel,
    hold: () => failure?.waiting?.stop(),
  });
  useDialogDismiss(cancel);
  return { cancel, onFocus: (event: FocusEvent<HTMLElement>) => { last.current = event.target as HTMLElement; } };
}

export interface FormOption { value: string; label: string }
/** OWN-D111: what a `custom` field's control is given. `id` goes on the control an error puts the keyboard on; the group is named by its legend. */
export interface CustomControl { id: string; value: string; onChange: (text: string) => void; testId: string }
export interface FormField<V> {
  name: keyof V & string;
  label: string;
  /** `date` is a text input read by the date grammar, with the "Choose a date" button beside it (OWN-D67; the form's `today` must be given). `checks` (OWN-D112): several of the options; the value is their comma list. */
  kind?: 'text' | 'textarea' | 'markdown' | 'select' | 'date' | 'checks' | 'custom';
  /** OWN-D111: the controls of a `custom` field, drawn in a group with the field's label. */
  render?: (control: CustomControl) => ReactNode;
  /** The choices of a select; a function when they follow another field (the milestones of the chosen project). */
  options?: readonly FormOption[] | ((values: V) => readonly FormOption[]);
  /** P2 (OWN-D69): the state of the read behind the choices. Until it is there the field keeps its value and the form cannot be saved. */
  list?: ListLoad;
  /** What the text may hold, when its editor does not say it (`holdsOf`). */
  holds?: TextHolds;
  optional?: boolean;
  /** OWN-D86: shown but off (a text or date field that does not apply now); `hint` says when it does. */
  disabled?: boolean;
  hint?: string;
  /** Left out of the form for these values (a field that only applies to one type). */
  hidden?: (values: V) => boolean;
  /** OWN-D80: a button under the form's own buttons that puts `text` in the field ("Back to calculated" empties the date); gone while the field holds that text. */
  action?: { label: string; text: string; testId: string };
}

interface FormProps<V extends Record<string, string>> {
  /** `project-milestoneform`: the form; inputs are `<testId>-<field>`, errors `<testId>-error-<field>`, the buttons `<testId>-save` and `-cancel`. */
  testId: string;
  fields: readonly FormField<V>[];
  initial: V;
  /** The client-side rules; an empty object means the form may be sent. */
  validate: (values: V) => Partial<Record<keyof V & string, string>>;
  /** The live reading of a field (a date read back, a weekend warning, a hint about the number). */
  read?: (field: keyof V & string, values: V) => FieldParse<unknown> | null;
  preview?: { projectId: string; operations: (values: V) => PreviewOp[] | null; say?: (preview: PreviewData, values: V) => string[] };
  /** Told every change, after `settle` (a field that resets another: a new target project clears the target milestone). */
  onValues?: (values: V) => void;
  settle?: (next: V, changed: keyof V & string) => V;
  pending: boolean;
  failure: EntryFailure | null;
  onCancel: () => void;
  onSubmit: (values: V) => void;
  saveLabel?: string;
  /** OWN-D112: the caller knows the server would refuse these values and says why in `failure`: Save is off until they change. */
  blockSave?: boolean;
  /** The server's today, for the month grid of the form's date fields. */
  today?: string;
  /** A function when it says something of the values as they are typed. */
  children?: ReactNode | ((values: V) => ReactNode);
}

export function EntryForm<V extends Record<string, string>>({ testId, fields, initial, validate, read, preview, onValues, settle, pending, failure, onCancel, onSubmit, saveLabel = 'Save', blockSave = false, today = '', children }: FormProps<V>) {
  const tid = (suffix: string): string => `${testId}-${suffix}`; // the caller's `testId` follows the pattern (UI-062)
  const [values, setValues] = useState(initial);
  const opened = useRef(initial);
  const [initialValues] = useState(initial);
  // OWN-D92: a date field is compared as the day it reads as, not as text
  const dayOf = (field: keyof V & string, of: V): unknown => { const reading = read?.(field, of); return reading?.ok ? reading.value : undefined; };
  const current = withSameDays(opened.current, values, fields.filter((field) => field.kind === 'date').map((field) => field.name), dayOf);
  const edit = useFormEdit(valuesChanged(opened.current, current), { pending, failure, onCancel });
  const [shown, setShown] = useState<Partial<Record<string, string>> | null>(null); // client-side errors, shown after the first Save
  const [refused, setRefused] = useState(false); // P2 (OWN-D69): Save was asked for while a choice list was not there
  const base = useId();
  const idOf = (name: string) => `${base}-${name}`;
  const visible = fields.filter((field) => !field.hidden?.(values));
  const blocked = blockedText(visible);
  const waits = fields.some((field) => field.list !== undefined);
  const change = (name: string, text: string) => {
    failure?.waiting?.stop(); // P1 (OWN-D68): the refused save held the older text: it is not sent again
    const raw = { ...values, [name]: text };
    const next = settle ? settle(raw, name as keyof V & string) : raw;
    setValues(next);
    onValues?.(next);
    setRefused(false);
    if (shown !== null) setShown(validate(next)); // an error clears as soon as the field is right
  };
  // OWN-D126 (UI-908): text shaped like a secret is marked as it is typed, Save is off, and nothing is asked of the server with it
  const typedFields = visible.filter((field) => field.kind !== 'select' && field.kind !== 'checks' && field.kind !== 'custom').map((field) => field.name).join(',');
  const secrets = useMemo(() => secretErrors(typedFields.split(','), initialValues, values), [typedFields, initialValues, values]);
  const secret = Object.keys(secrets).length > 0;
  const errors: Partial<Record<string, string>> = { ...failure?.fields, ...shown, ...secrets };
  const wrong = validate(values);
  const valid = !secret && Object.keys(wrong).length === 0;
  const cut = typedCut(visible.filter((field) => typedFields.split(',').includes(field.name) && wrong[field.name] === undefined)
    .map((field) => ({ label: field.label, text: values[field.name] ?? '', opened: initialValues[field.name] ?? '', holds: field.holds ?? holdsOf(field.name, field.kind ?? 'text') })));
  const line = usePreview(preview && valid ? preview.operations(values) : null, preview?.projectId ?? '', (data) => preview?.say?.(data, values) ?? []);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || blockSave || secret) return;
    // P2 (OWN-D69): said before the fields are checked ("Choose a person" helps no one while there are no people to choose from)
    const waiting = waitingFor(visible)[0];
    setRefused(waiting !== undefined);
    if (waiting) { document.getElementById(idOf(waiting.name))?.focus(); return; }
    const found = validate(values);
    setShown(found);
    const first = visible.find((field) => found[field.name]);
    if (first) { document.getElementById(idOf(first.name))?.focus(); return; }
    if (Object.keys(found).length > 0) return;
    onSubmit(values);
  }

  return (
    <form onSubmit={submit} onFocus={edit.onFocus} noValidate className="entry-form" data-testid={testId}>
      {failure && failure.message ? <p role="alert" className="field-error entry-form-error" data-testid={tid(`error`)}>{failure.message}</p> : null}
      {failure?.waiting ? <WaitingLine seconds={failure.waiting.seconds} testId={tid(`retrying`)} /> : null}
      {visible.map((field) => {
        const id = idOf(field.name);
        const reading = read?.(field.name, values) ?? null;
        const note = reading?.ok && (reading.note || reading.warn) ? reading : null;
        const waiting = field.list !== undefined && field.list.state !== 'ready' ? field.list : null;
        const describedBy = [waiting?.state === 'failed' ? `${id}-list` : null, waiting ? `${base}-blocked` : null, errors[field.name] ? `${id}-error` : null, field.hint ? `${id}-hint` : null, note ? `${id}-note` : null].filter(Boolean).join(' ') || undefined;
        // P3 (OWN-D70): the fix is taken with Alt+ArrowDown in the field or a click on its button, which is not a Tab stop; the keyboard ends in the field
        const fix = note?.fix;
        const applyFix = fix ? () => { change(field.name, fix.text); document.getElementById(id)?.focus(); } : undefined;
        const fixKeys = applyFix ? { 'aria-keyshortcuts': FIX_KEYS, onKeyDown: (event: KeyboardEvent) => { if (isFixKey(event)) { event.preventDefault(); applyFix(); } } } : {};
        const common = {
          ...NOT_A_CREDENTIAL, // P7 (OWN-D78)
          id,
          value: values[field.name] ?? '',
          'aria-invalid': errors[field.name] ? true : undefined,
          'aria-describedby': describedBy,
          'aria-required': field.optional ? undefined : true,
          'data-testid': `${testId}-${field.name}`,
        } as const;
        if (field.kind === 'custom') {
          return (
            <div className="field" key={field.name}>
              <fieldset className="entry-checks" aria-describedby={describedBy} data-testid={tid(field.name)}>
                <legend>{field.label}</legend>
                {field.render?.({ id, value: values[field.name] ?? '', onChange: (text) => change(field.name, text), testId: `${testId}-${field.name}` })}
              </fieldset>
              {field.hint ? <p id={`${id}-hint`} className="muted entry-line">{field.hint}</p> : null}
              {errors[field.name] ? <p id={`${id}-error`} role="alert" className="field-error" data-testid={tid(`error-${field.name}`)}>{errors[field.name]}</p> : null}
            </div>
          );
        }
        if (field.kind === 'checks') {
          const chosen = (values[field.name] ?? '').split(',').filter((value) => value !== '');
          const options = waiting ? [] : typeof field.options === 'function' ? field.options(values) : field.options ?? [];
          return (
            <div className="field" key={field.name}>
              <fieldset id={id} tabIndex={-1} className="entry-checks" aria-describedby={describedBy} data-testid={tid(field.name)}>
                <legend>{field.label}{field.optional ? <span className="muted"> (optional)</span> : null}</legend>
                {options.length === 0 ? <span className="muted">{waiting?.state === 'loading' ? 'Loading…' : waiting ? 'Not loaded' : 'Nothing to choose from yet'}</span> : null}
                {options.map((option) => (
                  <label key={option.value} className="entry-check">
                    <input type="checkbox" checked={chosen.includes(option.value)} onChange={(event) => change(field.name, (event.target.checked ? [...chosen, option.value] : chosen.filter((value) => value !== option.value)).join(','))} />
                    <span>{option.label}</span>
                  </label>
                ))}
              </fieldset>
              {waiting?.state === 'failed' ? (
                <p className="entry-line" data-testid={tid(`list-${field.name}`)}>
                  <span id={`${id}-list`} className="field-error">{failedText(waiting)}</span>{' '}
                  <Button size="sm" aria-label={`Try again to load the ${waiting.noun}`} testId={`${testId}-retry-${field.name}`} onClick={() => { waiting.reload(); document.getElementById(id)?.focus(); }}>Try again</Button>
                </p>
              ) : null}
              {field.hint ? <p id={`${id}-hint`} className="muted entry-line">{field.hint}</p> : null}
              {errors[field.name] ? <p id={`${id}-error`} role="alert" className="field-error" data-testid={tid(`error-${field.name}`)}>{errors[field.name]}</p> : null}
            </div>
          );
        }
        return (
          <div className="field" key={field.name}>
            <label htmlFor={id}>{field.label}{field.optional ? <span className="muted"> (optional)</span> : null}</label>
            {field.kind === 'select' ? (
              <select {...common} aria-busy={waiting?.state === 'loading' ? true : undefined} onChange={(event) => change(field.name, event.target.value)}>
                {shownOptions(typeof field.options === 'function' ? field.options(values) : field.options ?? [], values[field.name] ?? '', field.list).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            ) : field.kind === 'textarea' ? (
              <textarea {...common} rows={3} onChange={(event) => change(field.name, event.target.value)} />
            ) : field.kind === 'markdown' ? (
              <MarkdownEditor id={id} rows={4} testId={`${testId}-${field.name}`} value={values[field.name] ?? ''} invalid={Boolean(errors[field.name])} describedBy={describedBy} onChange={(text) => change(field.name, text)} />
            ) : field.kind === 'date' && today !== '' ? (
              <div className="entry-date-row">
                <input {...common} {...fixKeys} type="text" disabled={field.disabled} onChange={(event) => change(field.name, event.target.value)} />
                <DatePicker testId={`${testId}-${field.name}`} today={today} value={reading?.ok ? reading.value : null} clearable={field.optional === true} disabled={field.disabled} onPick={(text) => change(field.name, text)} focusField={() => document.getElementById(id)?.focus()} />
              </div>
            ) : (
              <input {...common} {...fixKeys} type="text" disabled={field.disabled} onChange={(event) => change(field.name, event.target.value)} />
            )}
            {waiting?.state === 'failed' ? (
              <p className="entry-line" data-testid={tid(`list-${field.name}`)}>
                <span id={`${id}-list`} className="field-error">{failedText(waiting)}</span>{' '}
                <Button size="sm" aria-label={`Try again to load the ${waiting.noun}`} testId={`${testId}-retry-${field.name}`} onClick={() => { waiting.reload(); document.getElementById(id)?.focus(); }}>Try again</Button>
              </p>
            ) : null}
            {field.hint ? <p id={`${id}-hint`} className="muted entry-line">{field.hint}</p> : null}
            {note ? (
              <p id={`${id}-note`} className="entry-line" data-testid={tid(`note-${field.name}`)}>
                {note.note ? <span className="muted">{note.note}</span> : null}
                {note.warn ? <> <Chip variant="warn" testId={`${testId}-weekend-${field.name}`}>{note.warn}</Chip></> : null}
                {note.fix ? <> <Button size="sm" variant="ghost" tabIndex={-1} testId={`${testId}-fix-${field.name}`} onClick={applyFix}>{note.fix.label}</Button> <span className="muted">{FIX_KEYS_SHOWN}</span></> : null}
              </p>
            ) : null}
            {/* P3 (OWN-D70): always there, so a warning is announced when its text arrives */}
            {field.kind === 'date' ? <span role="status" className="sr-only" data-testid={tid(`status-${field.name}`)}>{warningSpoken(reading)}</span> : null}
            {errors[field.name] ? <p id={`${id}-error`} role="alert" className="field-error" data-testid={tid(`error-${field.name}`)}>{errors[field.name]}</p> : null}
          </div>
        );
      })}
      {typeof children === 'function' ? children(values) : children}
      <CutLine text={cut} testId={tid('typedcut')} />
      {line ? <p role="status" className="muted entry-line entry-preview" data-testid={tid(`preview`)}>{line}</p> : null}
      {waits ? (
        <p id={`${base}-blocked`} role="status" className={`entry-line entry-blocked ${refused && blocked ? 'field-error' : 'muted'}`} data-testid={tid(`blocked`)}>
          {blocked ? `${refused ? 'Not saved. ' : ''}${blocked}` : refused ? 'Everything has loaded. You can save now.' : ''}
        </p>
      ) : null}
      <div className="dialog-actions">
        <Button testId={`${testId}-cancel`} onClick={edit.cancel} disabled={pending && failure === null}>Cancel</Button>
        {/* P2 (OWN-D69): not `disabled` while a list is missing: the browser would then swallow Enter without a word */}
        <Button type="submit" variant="primary" testId={`${testId}-save`} disabled={pending || blockSave || secret} aria-disabled={blocked ? true : undefined} aria-describedby={blocked ? `${base}-blocked` : undefined}>{pending ? 'Saving…' : saveLabel}</Button>
      </div>
      {/* OWN-D80: after Save, so the Tab path through the fields to Save is the same with and without it (P3) */}
      {visible.map((field) => (field.action && (values[field.name] ?? '') !== field.action.text ? (
        <p key={field.name} className="entry-line entry-field-action"><Button size="sm" testId={field.action.testId} disabled={pending} onClick={() => { change(field.name, field.action?.text ?? ''); document.getElementById(idOf(field.name))?.focus(); }}>{field.action.label}</Button></p>
      ) : null))}
    </form>
  );
}

interface ConfirmProps {
  /** `project-milestoneform-delete`: the buttons are `<testId>-cancel` and `<testId>-confirm`, the error `<testId>-error`. */
  testId: string;
  children: ReactNode;
  confirmLabel: string;
  pendingLabel?: string;
  /** `danger` (the default) for a delete. */
  confirmVariant?: 'danger' | 'primary';
  pending: boolean;
  failure: EntryFailure | null;
  preview?: { projectId: string; operations: PreviewOp[] | null; say?: (preview: PreviewData) => string[] };
  onCancel: () => void;
  onConfirm: () => void;
}

/** A confirmation that names the thing: focus starts on Cancel, Enter on the confirm button or a click sends it. */
export function EntryConfirm({ testId, children, confirmLabel, pendingLabel = 'Deleting…', confirmVariant = 'danger', pending, failure, preview, onCancel, onConfirm }: ConfirmProps) {
  const tid = (suffix: string): string => `${testId}-${suffix}`;
  const line = usePreview(preview?.operations ?? null, preview?.projectId ?? '', preview?.say);
  return (
    <form className="entry-form" data-testid={testId} onSubmit={(event) => { event.preventDefault(); if (!pending) onConfirm(); }}>
      {children}
      {line ? <p role="status" className="muted entry-line entry-preview" data-testid={tid(`preview`)}>{line}</p> : null}
      {failure && failure.message ? <p role="alert" className="field-error entry-form-error" data-testid={tid(`error`)}>{failure.message}</p> : null}
      {failure?.waiting ? <WaitingLine seconds={failure.waiting.seconds} testId={tid(`retrying`)} /> : null}
      <div className="dialog-actions">
        <Button testId={`${testId}-cancel`} onClick={onCancel} disabled={pending && failure === null}>Cancel</Button>
        <Button type="submit" variant={confirmVariant} testId={`${testId}-confirm`} disabled={pending}>{pending ? pendingLabel : confirmLabel}</Button>
      </div>
    </form>
  );
}
