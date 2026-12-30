// OWN-D26 (2026-12-16): the Add / Edit dialog and the Delete confirmation of the Waits section. The first write screen of the web app, so the
// pattern is small and plain: the dialog stays open with the user's input while the server refuses; on success it closes, a toast says what
// happened and the page is read again (`useEntryWrite`). Native `<dialog>` (components/Dialog) gives the focus trap and Esc.
import { useId, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Button, Dialog } from '../../components/index.ts';
import { NOT_A_CREDENTIAL } from '../../components/notACredential.ts';
import { DatePicker, WaitingLine, secretErrors, useEntryWrite, useFormEdit, valuesChanged, withSameDays } from '../../components/entry/index.ts';
import type { DateContext, EntryFailure, PreviewOp } from '../../components/entry/index.ts';
import { usePreview } from '../../components/entry/usePreview.ts';
import type { Written } from '../../api/writes.ts';
import { formatDate } from '../../dates.ts';
import { EMPTY_VALUES, MAX_DAYS, NAME_MAX, bodyOf, changedFields, endPreview, failureOf, readStart, startFallsOn, validateWait, valuesOf } from './waitForm.ts';
import type { WaitBody, WaitFieldErrors, WaitFormValues } from './waitForm.ts';
import { createWait, deleteWait, updateWait } from './waitWrites.ts';
import type { Wait } from './project.ts';

export type WaitDialogState = { kind: 'add' } | { kind: 'edit'; wait: Wait } | { kind: 'delete'; wait: Wait };

interface Props {
  state: WaitDialogState | null;
  projectId: string;
  /** The section's rows as the page holds them now: a save after a version conflict names the version read then (OWN-D126). */
  rows: readonly Wait[];
  /** The server's today and the fiscal year, for the start date (OWN-D92: read and shown as every other date field). */
  dates: Pick<DateContext, 'today' | 'fiscalYearStartMonth'>;
  onClose: () => void;
}

/**
 * OWN-D177: the `changes.preview` operation of the same write, as the other dialogs of the page ask it. Null when the write moves no day: only the start and the working
 * days do, so an edit asks with those alone, and an add sends a name that stands for the one typed: typing a name or a description asks nothing.
 */
export function waitPreview(action: { kind: 'add'; projectId: string; body: WaitBody } | { kind: 'edit'; wait: Pick<Wait, 'id' | 'version'>; patch: Partial<WaitBody> } | { kind: 'delete'; wait: Pick<Wait, 'id' | 'version'> }): PreviewOp[] | null {
  if (action.kind === 'add') return [{ op: 'create', entity: 'waits', data: { projectId: action.projectId, name: 'New wait', startDate: action.body.startDate, days: action.body.days } }];
  if (action.kind === 'delete') return [{ op: 'delete', entity: 'waits', id: action.wait.id, expectedVersion: action.wait.version }];
  const { startDate, days } = action.patch;
  if (startDate === undefined && days === undefined) return null;
  return [{ op: 'update', entity: 'waits', id: action.wait.id, expectedVersion: action.wait.version, data: { ...(startDate === undefined ? {} : { startDate }), ...(days === undefined ? {} : { days }) } }];
}

/** The preview line (UI-034), in the words and at the pace of every other dialog. Saving never waits for it. */
function PreviewLine({ projectId, operations, testId }: { projectId: string; operations: PreviewOp[] | null; testId: string }) {
  const line = usePreview(operations, projectId);
  return line ? <p role="status" className="muted entry-line entry-preview" data-testid={testId}>{line}</p> : null;
}

/** Both dialogs; `state` null keeps them closed. Always mounted so the native dialog restores focus to the control that opened it. */
export function WaitDialogs({ state, projectId, rows, dates, onClose }: Props) {
  // P1 (OWN-D68): the same write as every other dialog of the page (a 429 is waited out, the re-read after a stale refusal, the toast)
  const write = useEntryWrite<keyof WaitFieldErrors>((error, action) => ({ conflict: false, ...failureOf(error, action), current: null }), onClose);
  const { pending, failure, close } = write;
  const run = (action: 'save' | 'delete', work: () => Promise<Written>, done: string) => write.run(action, work, done, 'toast-wait');

  const form = state !== null && state.kind !== 'delete' ? state : null;
  const start: DateContext = { ...dates, reference: form?.kind === 'edit' ? form.wait.startDate : null }; // a relative start counts from the stored one
  const removal = state !== null && state.kind === 'delete' ? state.wait : null;

  return (
    <>
      <Dialog open={form !== null} title={form?.kind === 'edit' ? 'Edit wait' : 'Add wait'} testId="dialog-wait-form" onClose={close}>
        {form ? (
          <WaitForm
            key={form.kind === 'edit' ? form.wait.id : 'add'}
            initial={form.kind === 'edit' ? valuesOf(form.wait) : EMPTY_VALUES}
            dates={start}
            projectId={projectId}
            operations={(values) => {
              const body = bodyOf(values, start);
              return form.kind === 'add' ? waitPreview({ kind: 'add', projectId, body }) : waitPreview({ kind: 'edit', wait: write.latest(form.wait, rows), patch: changedFields(form.wait, values, start) });
            }}
            pending={pending}
            failure={failure}
            onCancel={close}
            onSubmit={(values) => {
              const body = bodyOf(values, start);
              if (form.kind === 'add') return run('save', () => createWait(projectId, body), `Wait "${body.name}" added.`);
              const patch = changedFields(form.wait, values, start);
              if (Object.keys(patch).length === 0) { close(); return Promise.resolve(); }
              return run('save', () => updateWait(write.latest(form.wait, rows), patch), `Wait "${body.name}" saved.`);
            }}
          />
        ) : null}
      </Dialog>
      <Dialog open={removal !== null} title="Delete wait" testId="dialog-wait-delete" onClose={close}>
        {removal ? (
          <form onSubmit={(event) => { event.preventDefault(); if (!pending) void run('delete', () => deleteWait(write.latest(removal, rows)), `Wait "${removal.name}" deleted.`); }}>
            <p>Delete the wait <strong>{removal.name}</strong>? Its working days no longer pause the people allocated to this project, and the End date is calculated again.</p>
            <PreviewLine projectId={projectId} operations={waitPreview({ kind: 'delete', wait: write.latest(removal, rows) })} testId="project-waitform-delete-preview" />
            {failure?.message ? <p role="alert" className="field-error" data-testid="project-waitform-error">{failure.message}</p> : null}
            {failure?.waiting ? <WaitingLine seconds={failure.waiting.seconds} testId="project-waitform-retrying" /> : null}
            <div className="dialog-actions">
              <Button testId="project-waitform-delete-cancel" onClick={close} disabled={pending && failure === null}>Cancel</Button>
              <Button type="submit" variant="danger" testId="project-waitform-delete-confirm" disabled={pending}>{pending ? 'Deleting…' : 'Delete wait'}</Button>
            </div>
          </form>
        ) : null}
      </Dialog>
    </>
  );
}

interface FormProps {
  initial: WaitFormValues;
  dates: DateContext;
  projectId: string;
  /** The dry run of the values of a valid form; null when the save moves no day. */
  operations: (values: WaitFormValues) => PreviewOp[] | null;
  pending: boolean;
  failure: EntryFailure | null;
  onCancel: () => void;
  onSubmit: (values: WaitFormValues) => Promise<void>;
}

function WaitForm({ initial, dates, projectId, operations, pending, failure, onCancel, onSubmit }: FormProps) {
  const [values, setValues] = useState(initial);
  const [opened] = useState(initial);
  const dayOf = (_field: string, of: { startDate: string }): string | undefined => { const read = readStart(of.startDate, dates); return read.ok ? read.value : undefined; };
  const edit = useFormEdit(valuesChanged({ ...opened }, withSameDays({ ...opened }, { ...values }, ['startDate'], dayOf)), { pending, failure, onCancel });
  const [shown, setShown] = useState<WaitFieldErrors | null>(null); // client-side errors, shown after the first Save
  const ids = { name: useId(), startDate: useId(), days: useId(), description: useId(), end: useId(), error: useId() };
  const set = (field: keyof WaitFormValues, text: string) => {
    failure?.waiting?.stop();
    const next = { ...values, [field]: text };
    setValues(next);
    if (shown !== null) setShown(validateWait(next, dates)); // errors clear as soon as the field is right
  };
  // OWN-D126 (UI-908): as in `EntryForm`: text shaped like a secret is marked as it is typed and Save is off
  const secrets = useMemo(() => secretErrors(['name', 'startDate', 'days', 'description'], opened, values), [opened, values]);
  const secret = Object.keys(secrets).length > 0;
  const errors: WaitFieldErrors = { ...failure?.fields, ...shown, ...secrets };
  const start = readStart(values.startDate, dates);
  const span = start.ok ? endPreview(start.value, values.days) : null;
  const valid = !secret && Object.keys(validateWait(values, dates)).length === 0;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || secret) return;
    const found = validateWait(values, dates);
    setShown(found);
    if (Object.keys(found).length > 0) {
      const first = (['name', 'startDate', 'days', 'description'] as const).find((field) => found[field]);
      if (first) document.getElementById(ids[first])?.focus();
      return;
    }
    void onSubmit(values);
  }

  const field = (name: keyof WaitFormValues) => ({
    ...NOT_A_CREDENTIAL, // P7 (OWN-D78)
    id: ids[name],
    'aria-invalid': errors[name] ? true : undefined,
    'aria-describedby': errors[name] ? `${ids[name]}-error` : name === 'days' ? `${ids[name]}-hint` : name === 'startDate' && start.ok ? `${ids[name]}-note` : undefined,
    value: values[name],
    onChange: (event: { target: { value: string } }) => set(name, event.target.value),
  });
  const message = (name: keyof WaitFormValues) => (errors[name] ? <p id={`${ids[name]}-error`} role="alert" className="field-error" data-testid={`project-waitform-error-${name}`}>{errors[name]}</p> : null);

  return (
    <form onSubmit={submit} onFocus={edit.onFocus} noValidate className="project-waitform" data-testid="project-waitform">
      {failure && failure.message ? <p id={ids.error} role="alert" className="field-error wait-form-error" data-testid="project-waitform-error">{failure.message}</p> : null}
      {failure?.waiting ? <WaitingLine seconds={failure.waiting.seconds} testId="project-waitform-retrying" /> : null}
      <div className="field">
        <label htmlFor={ids.name}>Name</label>
        <input type="text" maxLength={NAME_MAX * 2} required aria-required="true" data-testid="project-waitform-name" {...field('name')} />
        {message('name')}
      </div>
      <div className="field">
        <label htmlFor={ids.startDate}>Start date</label>
        <div className="entry-date-row">
          <input type="text" required aria-required="true" data-testid="project-waitform-start" {...field('startDate')} />
          {dates.today !== '' ? <DatePicker testId="project-waitform-start" today={dates.today} value={start.ok ? start.value : null} clearable={false} onPick={(text) => set('startDate', text)} focusField={() => document.getElementById(ids.startDate)?.focus()} /> : null}
        </div>
        {start.ok ? <p id={`${ids.startDate}-note`} className="muted entry-line" data-testid="project-waitform-note-start">{start.note}</p> : null}
        {message('startDate')}
      </div>
      <div className="field">
        <label htmlFor={ids.days}>Working days</label>
        <input type="text" inputMode="numeric" required aria-required="true" data-testid="project-waitform-days" {...field('days')} />
        <p id={`${ids.days}-hint`} className="muted wait-hint">A whole number from 1 to {MAX_DAYS}. Weekends and holidays do not count.</p>
        {message('days')}
      </div>
      <p className="wait-end" data-testid="project-waitform-endrow">
        <span id={ids.end}>Wait ends</span>{': '}{/* owner 2026-12-30: "End date" is the project's, in the preview line */}
        <output htmlFor={`${ids.startDate} ${ids.days}`} aria-labelledby={ids.end} data-testid="project-waitform-end">
          {span ? formatDate(span.endDate) : 'Enter a start date and working days'}
        </output>
        {span && start.ok && span.firstDay !== start.value ? <span className="muted"> ({startFallsOn(start.value)}, so the wait begins {formatDate(span.firstDay)})</span> : null}
      </p>
      <div className="field">
        <label htmlFor={ids.description}>Description <span className="muted">(optional)</span></label>
        <textarea rows={4} data-testid="project-waitform-description" {...field('description')} />
        {message('description')}
      </div>
      <PreviewLine projectId={projectId} operations={valid ? operations(values) : null} testId="project-waitform-preview" />
      <div className="dialog-actions">
        <Button testId="project-waitform-cancel" onClick={edit.cancel} disabled={pending && failure === null}>Cancel</Button>
        <Button type="submit" variant="primary" testId="project-waitform-save" disabled={pending || secret}>{pending ? 'Saving…' : 'Save'}</Button>
      </div>
    </form>
  );
}
