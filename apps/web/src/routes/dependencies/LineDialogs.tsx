// R2-DEPS (OWN-D127): the two dialogs of a tracker line: Resolve (a date, and which projects when the line is shared) and Edit (needed by, owner).
// Each holds the line as it was when it was opened, so a change made elsewhere meanwhile is refused with a conflict and never passed over unseen;
// once that was said, the next press uses the versions read since, as on the project page (OWN-D126).
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Dialog, ErrorState, LoadingState } from '../../components/index.ts';
import { EntryForm, listLoad, useEntryWrite } from '../../components/entry/index.ts';
import type { FormField } from '../../components/entry/index.ts';
import { usePeopleOptions } from '../../api/queries.ts';
import { refreshAfterWrite } from '../../api/writes.ts';
import { OWNER_TEXT, canResolve, readResolvedOn } from '../project/dependencyForm.ts';
import type { DependencyField } from '../project/dependencyForm.ts';
import {
  ALREADY_RESOLVED, NOT_OPEN, applyLine, lineFailure, lineName, lineOperations, lineOwnerOptions, lineStart, lineValues, needByHint, ownerHint, projectNames, readLine, readLineNeedBy, resolveInitial, resolveOperations,
  resolvedText, rowOptions, savedText, settleLine, tickedRows, validateLine, validateResolve, withLatest,
} from './writes.ts';
import type { Dates, LineOperation, LineValues, ResolveValues, StoredLineRow } from './writes.ts';
import type { TrackerGroup, TrackerRow } from './tracker.ts';

export interface LineDialogState { kind: 'resolve' | 'edit'; group: TrackerGroup }

type Write = ReturnType<typeof useEntryWrite<DependencyField>>;
interface FormProps { group: TrackerGroup; /** The tracker's rows as the page holds them now. */ rows: readonly TrackerRow[]; dates: Dates; write: Write }

/** Sends the updates; after a conflict was said in this dialog, with the latest versions. */
function useApply({ rows, write }: FormProps) {
  const behind = useRef(false);
  const conflict = write.failure?.conflict === true;
  useEffect(() => { if (conflict) behind.current = true; }, [conflict]);
  return (operations: LineOperation[], done: string) => {
    const sent = behind.current ? withLatest(operations, rows) : operations;
    void write.run('save', () => applyLine(sent), done, 'toast-dependency');
  };
}

function ResolveForm(props: FormProps) {
  const { group, dates, write } = props;
  const apply = useApply(props);
  const shared = group.rows.length > 1;
  const fields: FormField<ResolveValues>[] = [
    { name: 'resolvedOn', label: 'Resolved on', kind: 'date', optional: true, hint: 'The day it was really resolved. Leave empty for today.' },
    ...(shared ? [{ name: 'rows' as const, label: 'Projects', kind: 'checks' as const, options: rowOptions(group) }] : []),
  ];
  return (
    <EntryForm<ResolveValues>
      testId="deps-resolveform"
      today={dates.today}
      fields={fields}
      initial={resolveInitial(group)}
      validate={(values) => validateResolve(group, values, dates)}
      read={(field, values) => (field === 'resolvedOn' ? readResolvedOn(values.resolvedOn, dates) : null)}
      pending={write.pending}
      failure={write.failure}
      saveLabel="Resolve"
      onCancel={write.close}
      onSubmit={(values) => apply(resolveOperations(group, values, dates), resolvedText(group, tickedRows(group, values).length))}
    >
      <p className="entry-line">Mark <strong>{lineName(group)}</strong> as resolved{shared ? ' for the ticked projects' : <> for {projectNames(group.rows)}</>}.</p>
    </EntryForm>
  );
}

/** Puts the keyboard on the first control once the content has loaded: the dialog opened before there was one. */
function Loaded({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { (ref.current?.querySelector<HTMLElement>('input:not(:disabled), select') ?? ref.current?.querySelector<HTMLElement>('button'))?.focus(); }, []);
  return <div ref={ref}>{children}</div>;
}

/** The line was closed between the tracker's read and this one: there is nothing to edit, and the page is read again. */
function ClosedLine({ resolved, onClose }: { resolved: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  useEffect(() => { void refreshAfterWrite(queryClient).catch(() => undefined); }, [queryClient]); // a failed re-read shows its own error state on the page
  return (
    <>
      <p role="alert" className="field-error" data-testid="deps-lineform-closed">{resolved ? `${ALREADY_RESOLVED}.` : NOT_OPEN}</p>
      <div className="dialog-actions"><Button testId="deps-lineform-close" onClick={onClose}>Close</Button></div>
    </>
  );
}

function EditForm({ stored, ...props }: FormProps & { stored: readonly StoredLineRow[] }) {
  const { group, dates, write } = props;
  const apply = useApply(props);
  const [start] = useState(() => lineStart(group, stored)); // a later re-read must not move the values or the versions under the form
  const people = usePeopleOptions();
  const shared = group.rows.length > 1;
  const fields: FormField<LineValues>[] = [
    { name: 'needBy', label: 'Needed by', kind: 'date', optional: true, disabled: start.datedIds.length === 0, hint: needByHint(start) },
    { name: 'owner', label: 'Owner', kind: 'select', optional: true, list: listLoad(people, 'people'), options: (values) => lineOwnerOptions(start, people.data ?? [], values.owner), hint: ownerHint(start) },
    { name: 'ownerText', label: "Owner's name", hidden: (values) => values.owner !== OWNER_TEXT },
  ];
  return (
    <EntryForm<LineValues>
      testId="deps-lineform"
      today={dates.today}
      fields={fields}
      initial={lineValues(start)}
      settle={settleLine}
      validate={(values) => validateLine(start, values, dates)}
      read={(field, values) => (field === 'needBy' ? readLineNeedBy(start, values, dates) : null)}
      pending={write.pending}
      failure={write.failure}
      onCancel={write.close}
      onSubmit={(values) => {
        const operations = lineOperations(start, values, dates);
        if (operations.length === 0) { write.close(); return; }
        apply(operations, savedText(group, operations.length));
      }}
    >
      <p className="entry-line">Change <strong>{lineName(group)}</strong> for {shared ? 'every project of this line: ' : ''}{projectNames(group.rows)}.</p>
    </EntryForm>
  );
}

function EditLine(props: FormProps) {
  const { group, write } = props;
  const ids = group.rows.map((row) => row.dependencyId);
  const line = useQuery({ queryKey: ['dependency-line', ids], gcTime: 0, staleTime: 0, queryFn: () => readLine(ids) }); // never from the cache: the versions must be those of the values shown
  // the first answer decides: the re-read after a refusal must not take the form and its message away
  const [stored, setStored] = useState<readonly StoredLineRow[] | null>(null);
  if (stored === null && line.data !== undefined) setStored(line.data);
  if (stored === null) {
    if (!line.isError) return <LoadingState area="deps-line" rows={2} label="Loading the dependency" />;
    return (
      <Loaded>
        <ErrorState area="deps-line" error={line.error} onRetry={() => void line.refetch()} />
        <div className="dialog-actions"><Button testId="deps-lineform-close" onClick={write.close}>Close</Button></div>
      </Loaded>
    );
  }
  const closed = stored.filter((record) => !canResolve(record));
  return (
    <Loaded>
      {closed.length > 0 ? <ClosedLine resolved={closed.some((record) => record.status === 'resolved')} onClose={write.close} /> : <EditForm {...props} stored={stored} />}
    </Loaded>
  );
}

export function LineDialogs({ state, rows, dates, onClose }: { state: LineDialogState | null; rows: readonly TrackerRow[]; dates: Dates; onClose: () => void }) {
  const write = useEntryWrite<DependencyField>((error) => lineFailure(error, state?.kind ?? 'edit'), onClose);
  const resolving = state?.kind === 'resolve' ? state.group : null;
  const editing = state?.kind === 'edit' ? state.group : null;
  return (
    <>
      <Dialog open={resolving !== null} title="Resolve dependency" testId="dialog-deps-resolve" onClose={write.close}>
        {resolving ? <ResolveForm group={resolving} rows={rows} dates={dates} write={write} /> : null}
      </Dialog>
      <Dialog open={editing !== null} title="Edit dependency" testId="dialog-deps-edit" onClose={write.close}>
        {editing ? <EditLine group={editing} rows={rows} dates={dates} write={write} /> : null}
      </Dialog>
    </>
  );
}
