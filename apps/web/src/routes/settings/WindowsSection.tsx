// OWN-D111: Settings, Calendar windows (the `events` collection): add, edit and delete in a dialog, with the server's dry run said before the save.
// The holidays built in by OWN-D99 are listed below them for reading: they are worked out by rule, not stored. A window changes no working day.
import { useRef, useState } from 'react';
import { Button, DataTable, Dialog, EmptyState, ErrorState, LoadingState, Markdown } from '../../components/index.ts';
import type { Column } from '../../components/index.ts';
import { EntryConfirm, EntryForm, listLoad, useEntryWrite, useOpenerFocus } from '../../components/entry/index.ts';
import type { FormField } from '../../components/entry/index.ts';
import { labelOf } from '../../components/labels.ts';
import { useSession, useSettings, useToday } from '../../api/queries.ts';
import { formatSpan, weekdayDate } from '../../dates.ts';
import { useProjectOptions } from '../project/queries.ts';
import { useWindowRecords } from './queries.ts';
import { EMPTY_WINDOW, WINDOW_KINDS, builtInHolidays, dialogFailure, readWindowDate, settleWindow, validateWindow, windowBody, windowPatch, windowSentences, windowValues } from './reference.ts';
import type { CalendarWindow, WindowDates, WindowField, WindowValues } from './reference.ts';
import { canPlan } from './settings.ts';
import { createWindow, deleteWindow, updateWindow } from './writes.ts';

type Open = { kind: 'add' } | { kind: 'edit'; window: CalendarWindow } | { kind: 'delete'; window: CalendarWindow } | null;
const FIELD_NAMES: readonly WindowField[] = ['name', 'kind', 'start', 'finish', 'scope', 'projectIds', 'description'];

function Holidays({ today }: { today: string }) {
  const rows = builtInHolidays(today);
  if (rows.length === 0) return null;
  return (
    <section className="settings-block" aria-labelledby="settings-holidays" data-testid="settings-section-holidays">
      <h2 id="settings-holidays">Built-in holidays</h2>
      <p className="muted">These twelve holidays are built in. They are not working days, every year, and cannot be changed here. This year and next:</p>
      <ul className="settings-holidays">{rows.map((day) => <li key={day.date}><span className="num">{weekdayDate(day.date)}</span> {day.name}</li>)}</ul>
    </section>
  );
}

export function WindowsSection() {
  const windows = useWindowRecords();
  const session = useSession();
  const settings = useSettings();
  const today = useToday();
  const [open, setOpen] = useState<Open>(null);
  const [scope, setScope] = useState('all');
  const form = open?.kind === 'add' || open?.kind === 'edit' ? open : null;
  const anyProjects = windows.data?.some((window) => window.scope === 'projects') ?? false;
  const projects = useProjectOptions(form !== null || anyProjects);
  const add = useRef<HTMLButtonElement>(null);
  const remember = useOpenerFocus(open !== null, add);
  const close = () => setOpen(null);
  const write = useEntryWrite((error, action) => dialogFailure(error, 'calendar window', action, FIELD_NAMES), close);
  if (windows.isPending) return <LoadingState area="settings" label="Loading the calendar windows" />;
  if (!windows.data) return <ErrorState area="settings" error={windows.error} onRetry={() => void windows.refetch()} />;

  const rows = windows.data;
  const writer = canPlan(session.data);
  const dates: WindowDates = { today: today.data ?? '', fiscalYearStartMonth: settings.data?.fiscalYearStartMonth ?? 1 };
  const ready = today.data !== undefined && settings.data !== undefined; // a date is read against both
  const live = (window: CalendarWindow): CalendarWindow => rows.find((row) => row.id === window.id) ?? window;
  const titleOf = (id: string): string => projects.data?.find((project) => project.id === id)?.title ?? 'a project not listed';
  const scopeText = (window: CalendarWindow): string => (window.scope === 'all' ? labelOf('event.scope', 'all') : window.projectIds.map(titleOf).join(', '));
  const openWith = (next: NonNullable<Open>, trigger: HTMLElement) => { remember(trigger); setScope(next.kind === 'add' ? 'all' : next.window.scope); setOpen(next); };

  const stored = form?.kind === 'edit' ? form.window : undefined;
  const known = projects.data?.map((project) => ({ value: project.id, label: project.title })) ?? [];
  const fields: readonly FormField<WindowValues>[] = [
    { name: 'name', label: 'Name' },
    { name: 'kind', label: 'Type', kind: 'select', options: WINDOW_KINDS.map((value) => ({ value, label: labelOf('event.kind', value) })) },
    { name: 'start', label: 'First day', kind: 'date' },
    { name: 'finish', label: 'Last day', kind: 'date' },
    { name: 'scope', label: 'Applies to', kind: 'select', options: ['all', 'projects'].map((value) => ({ value, label: labelOf('event.scope', value) })) },
    {
      name: 'projectIds', label: 'Projects', kind: 'checks', hidden: (values) => values.scope !== 'projects', ...(scope === 'projects' ? { list: listLoad(projects, 'projects') } : {}),
      // a stored project the list does not hold stays a choice, so saving another field does not drop it
      options: [...known, ...(stored?.projectIds ?? []).filter((id) => !known.some((option) => option.value === id)).map((id) => ({ value: id, label: 'A project not in this list' }))],
    },
    { name: 'warns', label: 'Schedule notes for dates in it', kind: 'select', options: [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] },
    { name: 'description', label: 'Description', kind: 'markdown', optional: true },
  ];
  const patchOf = (values: WindowValues) => (stored ? windowPatch(stored, windowBody(values, dates, stored)) : {});

  const columns: Column<CalendarWindow>[] = [
    { key: 'name', header: 'Name', render: (window) => <span data-testid={`settings-window-${window.id}-name`}>{window.name}</span> },
    { key: 'kind', header: 'Type', render: (window) => labelOf('event.kind', window.kind) },
    { key: 'dates', header: 'Dates', render: (window) => <span data-testid={`settings-window-${window.id}-dates`}>{formatSpan(window.start, window.finish)}</span> },
    { key: 'scope', header: 'Applies to', render: scopeText },
    { key: 'warns', header: 'Schedule notes', render: (window) => (window.blocksMilestones ? 'Yes' : 'No') },
    { key: 'description', header: 'Description', render: (window) => (window.description ? <Markdown source={window.description} testId={`settings-window-${window.id}-description`} /> : <span className="muted">None</span>) },
    ...(writer ? [{
      key: 'actions', header: 'Actions',
      render: (window: CalendarWindow) => (
        <span className="settings-actions">
          <Button size="sm" disabled={!ready} aria-label={`Edit ${window.name}`} testId={`settings-window-${window.id}-edit`} onClick={(event) => openWith({ kind: 'edit', window }, event.currentTarget)}>Edit</Button>
          <Button size="sm" aria-label={`Delete ${window.name}`} testId={`settings-window-${window.id}-delete`} onClick={(event) => openWith({ kind: 'delete', window }, event.currentTarget)}>Delete</Button>
        </span>
      ),
    }] : []),
  ];
  const removal = open?.kind === 'delete' ? open.window : null;

  return (
    <>
      <p className="muted">A calendar window is shown on the Roadmap. It does not change which days are working days, so it moves no End date. With schedule notes on, a milestone or an End date that falls in it gets a note.</p>
      {writer ? <p><Button ref={add} variant="primary" disabled={!ready} testId="settings-window-add" onClick={(event) => openWith({ kind: 'add' }, event.currentTarget)}>Add calendar window</Button></p> : null}
      {rows.length === 0 ? <EmptyState area="settings" title="No calendar windows yet" /> : (
        <div className="settings-table"><DataTable columns={columns} rows={rows} rowKey={(window) => window.id} caption="Calendar windows" testId="settings-windows-table" rowTestId={(window) => `settings-window-${window.id}`} regionLabel="Calendar windows table" /></div>
      )}
      <Holidays today={dates.today} />
      <Dialog open={form !== null} title={form?.kind === 'edit' ? 'Edit calendar window' : 'Add calendar window'} testId="dialog-settings-window" onClose={write.close}>
        {form ? (
          <EntryForm<WindowValues>
            testId="settings-windowform"
            today={dates.today}
            fields={fields}
            initial={stored ? windowValues(stored) : EMPTY_WINDOW}
            settle={settleWindow}
            onValues={(values) => setScope(values.scope)}
            validate={(values) => validateWindow(values, dates, stored)}
            read={(field, values) => (field === 'start' || field === 'finish' ? readWindowDate(field, values, dates, stored) : null)}
            preview={{
              projectId: '',
              operations: (values) => {
                if (!stored) return [{ op: 'create', entity: 'events', data: { ...windowBody(values, dates) } }];
                const patch = patchOf(values);
                return Object.keys(patch).length === 0 ? null : [{ op: 'update', entity: 'events', id: stored.id, expectedVersion: live(stored).version, data: { ...patch } }];
              },
              say: windowSentences,
            }}
            pending={write.pending}
            failure={write.failure}
            onCancel={write.close}
            onSubmit={(values) => {
              const name = values.name.normalize('NFC').trim();
              if (!stored) { void write.run('save', () => createWindow(windowBody(values, dates)), `Calendar window "${name}" added.`, 'toast-settings'); return; }
              const patch = patchOf(values);
              if (Object.keys(patch).length === 0) { close(); return; }
              const target = write.failure?.conflict ? live(stored) : stored; // after a conflict was said, Save means "keep mine"
              void write.run('save', () => updateWindow(target, patch), `Calendar window "${name}" saved.`, 'toast-settings');
            }}
          />
        ) : null}
      </Dialog>
      <Dialog open={removal !== null} title="Delete calendar window" testId="dialog-settings-delete" onClose={write.close}>
        {removal ? (
          <EntryConfirm
            testId="settings-delete"
            confirmLabel="Delete calendar window"
            pending={write.pending}
            failure={write.failure}
            preview={{ projectId: '', operations: [{ op: 'delete', entity: 'events', id: removal.id, expectedVersion: live(removal).version }], say: windowSentences }}
            onCancel={write.close}
            onConfirm={() => void write.run('delete', () => deleteWindow(write.failure?.conflict ? live(removal) : removal), `Calendar window "${removal.name}" deleted.`, 'toast-settings')}
          >
            <p>Delete the calendar window <strong>{removal.name}</strong>?</p>
          </EntryConfirm>
        ) : null}
      </Dialog>
      <span className="sr-only" data-testid="settings-ready" />
    </>
  );
}
