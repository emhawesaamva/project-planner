// R4-PASTE (OWN-D152, OWN-D153, UI-709): "Paste tasks…" of the project page. The text is read while it is typed or pasted; below it every row is listed
// with what was read and what is wrong with it, and for the ticked rows the server's dry run of the same change set says what the paste does to the End
// date. Nothing is added before that answer is on screen. One Add is one `changes.apply`: all the tasks or none, one toast, one Undo (OWN-D139).
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button, Dialog, useToasts } from '../../components/index.ts';
import { WaitingLine, entryFailure, outcomeUnknown, previewText, staleAfterRefusal, useEntryWrite, useFormEdit } from '../../components/entry/index.ts';
import type { EntryFailure } from '../../components/entry/index.ts';
import { waitingText } from '../../components/entry/preview.ts';
import { useDryRun } from '../../components/entry/usePreview.ts';
import type { DryRun } from '../../components/entry/usePreview.ts';
import { formatDate, serverText } from '../../dates.ts';
import { applyOperations } from '../fluent/changes.ts';
import type { UnitContext } from '../project/project.ts';
import type { ProjectBundle } from '../project/queries.ts';
import { COLUMN_LABEL, COLUMN_ORDER, PASTE_MAX_ROWS, addedText, doneLine, isMilestoneProblem, leftOver, parsePaste, pasteOperations, pickOptions, refusalOf, rowValues, sizeLine, summaryText, tickedRows, tooManyText, warningLines, withPicks } from './paste.ts';
import type { PasteRow, Refusal } from './paste.ts';
import './paste.css';

export const PLAN_CHANGED = 'The project changed since this preview. Nothing was added. It was read again: check the preview, then add again.';

type Answer = DryRun;

function Row({ row, checked, onTick, pick, onPick, refused, bundle, units }: { row: PasteRow; checked: boolean; onTick: (on: boolean) => void; pick: string | undefined; onPick: (value: string) => void; refused: readonly string[]; bundle: ProjectBundle; units: UnitContext }) {
  const id = useId();
  const wrong = row.problems.length > 0;
  const picker = pick !== undefined || row.problems.some(isMilestoneProblem);
  return (
    <li className="paste-row" data-testid={`project-paste-row-${row.number}`} data-state={wrong ? 'problem' : checked ? 'ticked' : 'off'}>
      <input id={id} type="checkbox" data-testid={`project-paste-row-${row.number}-check`} checked={checked} disabled={wrong} aria-describedby={`${id}-about`} onChange={(event) => onTick(event.target.checked)} />
      <div className="paste-row-body">
        <label htmlFor={id} className="paste-row-name"><span className="muted">{row.number}.</span> {row.name === '' ? <em>No name</em> : row.name}</label>
        <div id={`${id}-about`}>
          <p className="paste-row-values" data-testid={`project-paste-row-${row.number}-values`}>{rowValues(row, { milestones: bundle.milestones, units })}</p>
          {row.problems.map((problem) => <p key={problem.kind} className="field-error" data-testid={`project-paste-row-${row.number}-problem-${problem.kind}`}>Not added: {problem.text}</p>)}
          {refused.map((line) => <p key={line} className="field-error" data-testid={`project-paste-row-${row.number}-refused`}>The server refuses this row: {line}</p>)}
          {row.notes.map((note) => <p key={note} className="muted paste-row-note" data-testid={`project-paste-row-${row.number}-note`}>{note}</p>)}
        </div>
        {picker ? (
          <label className="paste-row-pick">
            <span>Milestone for row {row.number}{row.milestoneText === '' ? '' : ` ("${row.milestoneText}")`}</span>
            <select data-testid={`project-paste-row-${row.number}-milestone`} value={pick ?? 'unset'} onChange={(event) => onPick(event.target.value)}>
              {pick === undefined ? <option value="unset" disabled>Choose a milestone</option> : null}
              {pickOptions(bundle.milestones).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
        ) : null}
      </div>
    </li>
  );
}

function Result({ answer, refusal, lines, ticked, onRetry }: { answer: Answer; refusal: Refusal | null; lines: readonly string[] | null; ticked: number; onRetry: () => void }) {
  const dependents = answer.state === 'ready' && answer.data.valid ? waitingText(answer.data.impact?.waitingChanges) : '';
  return (
    <div role="status" className="paste-result" data-testid="project-paste-result" data-state={refusal ? 'refused' : answer.state}>
      {lines ? <ul>{lines.map((line) => <li key={line}>{line}</li>)}</ul> : null}
      {dependents ? <p className="entry-dependents" data-testid="project-paste-dependents">{dependents}</p> : null}
      {refusal ? <p className="field-error" data-testid="project-paste-refused">Nothing can be added: the server refuses these tasks. {refusal.general.join(' ')}{refusal.rows.size > 0 ? ` ${refusal.general.length > 0 ? 'Also see' : 'See'} the ${refusal.rows.size === 1 ? 'row' : 'rows'} marked above; untick or correct ${refusal.rows.size === 1 ? 'it' : 'them'}.` : ''}</p> : null}
      {answer.state === 'waiting' ? <p className="muted">Working out the End date…</p> : null}
      {answer.state === 'limited' ? <p>Too many requests in the last minute. This is asked again by itself, within a minute. Nothing can be added until it is answered.</p> : null}
      {answer.state === 'failed' ? <p><span className="field-error">What this does to the End date could not be read. Nothing can be added until it is.</span> <Button size="sm" testId="project-paste-retry" onClick={onRetry}>Try again</Button></p> : null}
      {answer.state === 'none' ? <p className="muted">{ticked === 0 ? 'No row is ticked: there is nothing to add.' : ''}</p> : null}
    </div>
  );
}

function PasteForm({ bundle, units, today, onClose }: { bundle: ProjectBundle; units: UnitContext; today: string; onClose: () => void }) {
  const projectId = bundle.project.id;
  const textId = useId();
  const [text, setText] = useState('');
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const [picks, setPicks] = useState<ReadonlyMap<string, string>>(new Map());
  const [attempt, setAttempt] = useState(0);
  // OWN-D166: the rows that were not added stay in the dialog; `rest` is set when a save has left some
  const textarea = useRef<HTMLTextAreaElement>(null);
  const [rest] = useState<{ now: ReturnType<typeof leftOver> }>({ now: null });
  const [kept, setKept] = useState('');
  const { above } = useToasts();
  useEffect(() => { // the toast's Undo is used while the dialog stays open (OWN-D150 d)
    if (kept === '') return undefined;
    above(textarea.current?.closest('dialog') ?? null);
    return () => above(null);
  }, [kept, above]);
  const write = useEntryWrite<string>((error): EntryFailure<string> => {
    if (!outcomeUnknown(error)) setAttempt((now) => now + 1); // refused: what the paste does is asked again, for the plan as it is now; when no answer came, the same can be sent again (OWN-D166)
    const failure = entryFailure<string>(error, { noun: 'tasks', action: 'save' });
    return staleAfterRefusal(error) ? { ...failure, message: PLAN_CHANGED, conflict: false } : { ...failure, message: failure.message || Object.values(failure.fields).join(' ') };
  }, () => {
    const left = rest.now;
    rest.now = null;
    if (left === null) { onClose(); return; }
    setText(left.text);
    setUnticked(left.unticked);
    setPicks(new Map());
    setKept(left.rows === 1 ? 'The other tasks were added. This row was not: put it right and add it, or cancel.' : `The other tasks were added. These ${left.rows} rows were not: put them right and add them, or cancel.`);
    textarea.current?.focus();
  });
  const edit = useFormEdit(text.trim() !== '', { pending: write.pending, failure: write.failure, onCancel: write.close });

  const paste = useMemo(() => parsePaste(text, { tasks: bundle.tasks, milestones: bundle.milestones, units }), [text, bundle.tasks, bundle.milestones, units]);
  const rows = useMemo(() => withPicks(paste.rows, picks, bundle.milestones), [paste.rows, picks, bundle.milestones]);
  const ticked = useMemo(() => (paste.tooMany ? [] : tickedRows(rows, unticked)), [paste.tooMany, rows, unticked]);
  const operations = useMemo(() => (ticked.length === 0 || today === '' ? null : pasteOperations(ticked, projectId, today)), [ticked, projectId, today]);
  const answer = useDryRun(operations, attempt);

  const refusal = answer.state === 'refused' ? refusalOf(answer.error.errors, answer.error.detail, ticked)
    : answer.state === 'ready' && !answer.data.valid ? refusalOf(answer.data.errors, '', ticked) : null;
  const ready = answer.state === 'ready' && answer.data.valid ? answer.data : null;
  const lines = ready ? [
    previewText(ready, projectId).replace(/\.$/, ''),
    ...[sizeLine(ready.sideEffects, projectId, units), doneLine(ticked, formatDate(today)), ...warningLines(ready.warnings)].filter((line): line is string => line !== null).map((line) => line.replace(/\.$/, '')),
  ].filter((line) => line !== '').map((line) => `${line}.`) : null;

  const tick = (row: PasteRow, on: boolean) => { write.failure?.waiting?.stop(); setUnticked((now) => { const next = new Set(now); if (on) next.delete(row.key); else next.add(row.key); return next; }); };
  const pickOf = (row: PasteRow, value: string) => { write.failure?.waiting?.stop(); setPicks((now) => new Map(now).set(row.key, value)); };
  const save = () => {
    if (ready === null || refusal !== null || operations === null || write.pending) return;
    const left = leftOver(paste, rows, unticked);
    void write.run('save', async () => {
      const written = await applyOperations(operations, ready.previewHash);
      rest.now = left;
      // the server says these two of one task without its name; the toast names it, and the rows have said the other
      return { ...written, warnings: written.warnings.filter((warning) => !['task.unsized', 'task.name_duplicate'].includes((warning as { code?: string }).code ?? '')) };
    }, addedText(ticked, rows.length - ticked.length), 'toast-paste');
  };
  const columns = paste.header ?? COLUMN_ORDER;
  return (
    <form className="entry-form paste-form" data-testid="project-pasteform" noValidate onFocus={edit.onFocus} onSubmit={(event) => { event.preventDefault(); save(); }}>
      {kept ? <p role="status" className="entry-dependents" data-testid="project-paste-kept">{kept}</p> : null}
      <label htmlFor={textId}>Tasks, one per line</label>
      <textarea
        id={textId}
        ref={textarea}
        rows={6}
        wrap="off"
        spellCheck={false}
        data-testid="project-paste-text"
        aria-describedby={`${textId}-hint`}
        value={text}
        onChange={(event) => { write.failure?.waiting?.stop(); setText(event.target.value); }}
      />
      <p id={`${textId}-hint`} className="muted entry-line" data-testid="project-paste-hint">
        Paste rows copied from a spreadsheet, or type one name per line. Columns in this order: name, days, status, milestone, Jira keys; only the name is needed. A first row that names the columns is recognised. At most {PASTE_MAX_ROWS} rows.
      </p>
      {paste.rows.length > 0 ? (
        <>
          <p className="entry-line" data-testid="project-paste-columns">
            {paste.header ? 'The first row names the columns and is not a task. ' : ''}Columns read: {columns.map((column) => COLUMN_LABEL[column]).join(', ')}.
            {paste.ignored.length > 0 ? <> <span data-testid="project-paste-ignored">Ignored columns: {paste.ignored.join(', ')}.</span></> : null}
            {paste.extraCells > 0 ? <> <span data-testid="project-paste-extra">{paste.extraCells === 1 ? '1 row has' : `${paste.extraCells} rows have`} more cells than are read; the rest is ignored.</span></> : null}
          </p>
          {paste.tooMany ? <p role="alert" className="field-error" data-testid="project-paste-limit">{tooManyText(paste.rows.length)}</p> : (
            <>
              <p className="entry-line" data-testid="project-paste-summary"><strong>{summaryText(rows, ticked.length)}</strong></p>
              <ul className="paste-rows" data-testid="project-paste-rows" aria-label="Rows read from the text">
                {rows.map((row) => (
                  <Row key={row.key} row={row} checked={row.problems.length === 0 && !unticked.has(row.key)} onTick={(on) => tick(row, on)} pick={picks.get(row.key)} onPick={(value) => pickOf(row, value)} refused={refusal?.rows.get(row.key) ?? []} bundle={bundle} units={units} />
                ))}
              </ul>
              <Result answer={answer} refusal={refusal} lines={lines} ticked={ticked.length} onRetry={() => setAttempt((now) => now + 1)} />
            </>
          )}
        </>
      ) : null}
      {write.failure && write.failure.message ? <p role="alert" className="field-error entry-form-error" data-testid="project-pasteform-error">{serverText(write.failure.message)}</p> : null}
      {write.failure?.waiting ? <WaitingLine seconds={write.failure.waiting.seconds} testId="project-pasteform-retrying" /> : null}
      <div className="dialog-actions">
        <Button testId="project-pasteform-cancel" onClick={edit.cancel} disabled={write.pending && write.failure === null}>Cancel</Button>
        <Button type="submit" variant="primary" testId="project-pasteform-save" disabled={ready === null || refusal !== null || write.pending}>{write.pending ? 'Adding…' : ticked.length === 0 ? 'Add tasks' : `Add ${ticked.length} ${ticked.length === 1 ? 'task' : 'tasks'}`}</Button>
      </div>
    </form>
  );
}

/** `bundle` is the project as the page holds it now: after a refusal it is read again and the rows are judged against it. */
export function PasteDialog({ bundle, units, today, onClose }: { bundle: ProjectBundle; units: UnitContext; today: string; onClose: () => void }) {
  return (
    <Dialog open title="Paste tasks" testId="dialog-paste" onClose={onClose}>
      <PasteForm bundle={bundle} units={units} today={today} onClose={onClose} />
    </Dialog>
  );
}
