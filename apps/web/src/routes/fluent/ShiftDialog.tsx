// R3-FLUENT (OWN-D138, UI-708): Shift dates, for one project (its page) or the selected ones (the Projects table). It lists every date that would move and, from
// the server's dry run of the same change set, what that does to the End dates. The button that confirms is off until that answer is on screen.
import { useState } from 'react';
import { Button, Dialog, ErrorState, LoadingState } from '../../components/index.ts';
import { EntryForm, conflictInDialog, entryFailure, useEntryWrite } from '../../components/entry/index.ts';
import type { FormField, PreviewAnswer } from '../../components/entry/index.ts';
import { waitingText } from '../../components/entry/preview.ts';
import { LIMITED_TEXT, usePreviewAnswer } from '../../components/entry/usePreview.ts';
import { useSettings, useToday } from '../../api/queries.ts';
import { formatDate, serverText, weekdayDate } from '../../dates.ts';
import { applyOperations } from './changes.ts';
import { useShiftItems } from './reads.ts';
import { openProjects, planOf, readFrom, readShiftDays, resultLines, shiftSaid, validateShift } from './shift.ts';
import type { ShiftField, ShiftItems, ShiftPlan, ShiftProject, ShiftValues } from './shift.ts';
import './fluent.css';

const FIELDS: readonly FormField<ShiftValues>[] = [
  { name: 'from', label: 'Move what is dated on or after', kind: 'date' },
  { name: 'days', label: 'Working days', hint: 'Weekends and holidays are skipped: a moved date is always a working day.' },
  { name: 'direction', label: 'Direction', kind: 'select', options: [{ value: 'later', label: 'Later' }, { value: 'earlier', label: 'Earlier' }] },
];

/** A list, not a table: the new date is on screen at every width. */
function Moves({ plan, several }: { plan: ShiftPlan; several: boolean }) {
  const groups = [...new Set(plan.moves.map((move) => move.project))];
  return (
    <div className="fluent-moves" data-testid="project-shift-moves">
      {groups.map((project) => (
        <div key={project}>
          {several ? <p><strong>{project}</strong></p> : null}
          <ul>{plan.moves.filter((move) => move.project === project).map((move) => <li key={move.id}>{move.what}: {formatDate(move.before)} → <strong>{weekdayDate(move.after)}</strong></li>)}</ul>
        </div>
      ))}
    </div>
  );
}

function Result({ answer, plan, projects, onRetry }: { answer: PreviewAnswer; plan: ShiftPlan; projects: readonly ShiftProject[]; onRetry: () => void }) {
  const kept = plan.kept;
  const limited = answer.state === 'failed' && answer.limited;
  return (
    <div role="status" className="fluent-result" data-testid="project-shift-result" data-state={limited ? 'limited' : answer.state}>
      {answer.state === 'ready' && answer.data.valid ? <ul>{resultLines(answer.data, projects).map((line) => <li key={line}>{line}</li>)}</ul> : null}
      {answer.state === 'ready' && answer.data.valid && waitingText(answer.data.impact?.waitingChanges) ? <p className="entry-dependents" data-testid="project-shift-dependents">{waitingText(answer.data.impact?.waitingChanges)}</p> : null}
      {answer.state === 'ready' && !answer.data.valid ? <p className="field-error">This cannot be saved: {[...new Set(answer.data.errors.map((error) => serverText(error.message)))].join(' ')}</p> : null}
      {answer.state === 'waiting' ? <p className="muted">Working out the End dates…</p> : null}
      {limited ? <p>{LIMITED_TEXT} Nothing can be moved until it is answered.</p> : null}
      {answer.state === 'failed' && !limited ? <p><span className="field-error">What this does to the End dates could not be read. Nothing can be moved until it is.</span> <Button size="sm" testId="project-shift-retry" onClick={onRetry}>Try again</Button></p> : null}
      {kept.length > 0 ? <p data-testid="project-shift-kept">Deadlines do not move: {kept.map((one) => `"${one.name}"${projects.length > 1 ? ` of ${one.project}` : ''} ${formatDate(one.date)}`).join('; ')}.</p> : null}
    </div>
  );
}

interface Loaded { projects: readonly ShiftProject[]; items: ShiftItems }

function ShiftForm({ live, dates, onClose, onSaved }: { live: Loaded; dates: { today: string; fiscalYearStartMonth: number }; onClose: () => void; onSaved: () => void }) {
  const [opened] = useState(live); // as BulkDialog: the form works on what it opened with, until the server says that something changed meanwhile
  const [rebased, setRebased] = useState(false);
  const { projects, items } = rebased ? live : opened;
  const [initial] = useState<ShiftValues>(() => ({ from: formatDate(dates.today), days: '', direction: 'later' }));
  const [values, setValues] = useState(initial);
  const [attempt, setAttempt] = useState(0);
  const [saved] = useState({ done: false });
  const write = useEntryWrite<ShiftField>((error) => {
    const failure = conflictInDialog(entryFailure<ShiftField>(error, { noun: 'plan', action: 'save' }), 'save');
    if (failure.conflict) setRebased(true);
    return failure;
  }, () => { onClose(); if (saved.done) onSaved(); });
  const wrong = Object.keys(validateShift(values, projects, items, dates)).length > 0;
  const plan = wrong ? null : planOf(values, projects, items, dates);
  const answer = usePreviewAnswer(plan?.operations ?? null, attempt);
  const shown = answer.state === 'ready' && answer.data.valid;
  const open = openProjects(projects);
  const closed = projects.filter((project) => !open.includes(project));
  return (
    <EntryForm<ShiftValues>
      testId="project-shiftform"
      today={dates.today}
      fields={FIELDS}
      initial={initial}
      onValues={setValues}
      validate={(next) => validateShift(next, projects, items, dates)}
      read={(field, next) => (field === 'from' ? readFrom(next, dates) : null)}
      saveLabel="Move dates"
      blockSave={plan !== null && !shown}
      pending={write.pending}
      failure={write.failure}
      onCancel={write.close}
      onSubmit={(next) => {
        const days = readShiftDays(next);
        if (plan === null || days === null) return;
        void write.run('save', async () => { const written = await applyOperations(plan.operations); saved.done = true; return written; }, shiftSaid(plan, days), 'toast-shift');
      }}
    >
      {plan && open.length > 1 ? null : <p className="entry-line" data-testid="project-shift-projects">{open.map((project) => project.title).join(', ')}</p>}
      {closed.length > 0 ? <p className="entry-line muted" data-testid="project-shift-closed">Closed, so not moved: {closed.map((project) => project.title).join(', ')}.</p> : null}
      {plan ? <Moves plan={plan} several={open.length > 1} /> : null}
      {plan ? <Result answer={answer} plan={plan} projects={open} onRetry={() => setAttempt((now) => now + 1)} /> : <p className="muted entry-line">Done milestones, waits that are over and deadlines stay. A calculated milestone has no date of its own: it follows.</p>}
    </EntryForm>
  );
}

/** `projects` are the rows as the page holds them now. */
export function ShiftDialog({ projects, onClose, onSaved = () => undefined }: { projects: readonly ShiftProject[]; onClose: () => void; onSaved?: () => void }) {
  const [ids] = useState(() => openProjects(projects).map((project) => project.id));
  const items = useShiftItems(ids);
  const today = useToday();
  const settings = useSettings();
  const queries = [items, today, settings];
  const failed = queries.find((query) => query.isError && query.data === undefined);
  const ready = items.data && today.data && settings.data ? { items: items.data, dates: { today: today.data, fiscalYearStartMonth: settings.data.fiscalYearStartMonth } } : null;
  // two dialogs, not one that changes: the form opens anew, so the keyboard starts on its first field
  return ready ? (
    <Dialog key="form" open title="Shift dates" testId="dialog-shift" onClose={onClose}>
      <ShiftForm live={{ projects, items: ready.items }} dates={ready.dates} onClose={onClose} onSaved={onSaved} />
    </Dialog>
  ) : (
    <Dialog key="loading" open title="Shift dates" testId="dialog-shift" onClose={onClose}>
      {failed ? <ErrorState area="project-shift" error={failed.error} onRetry={() => { for (const query of queries) if (query.isError) void query.refetch(); }} /> : <LoadingState area="project-shift" rows={3} label="Loading the dates" />}
      <div className="dialog-actions"><Button testId="project-shift-close" onClick={onClose}>Close</Button></div>
    </Dialog>
  );
}
