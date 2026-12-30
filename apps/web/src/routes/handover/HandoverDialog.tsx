// R4-HANDOVER (OWN-D152, OWN-D155, OWN-D156, UI-712): "Hand over…" on a person's row of a project (the Assignments section of its page and the people
// panel of the Roadmap). The other person is chosen; the dialog says what moves and, from the server's dry run of the same change set, what that does to
// the End date and to the load of both. Nothing is saved before that answer is on screen. One save is one `changes.apply`: everything or nothing, one
// toast, one Undo (OWN-D139). It happens at once: an assignment has no dates (OWN-D128).
import { useId, useMemo, useState } from 'react';
import { usePeopleOptions } from '../../api/queries.ts';
import { Button, Dialog, ErrorState, LoadingState } from '../../components/index.ts';
import { CutLine, WaitingLine, entryFailure, outcomeUnknown, staleAfterRefusal, useEntryWrite, useFormEdit } from '../../components/entry/index.ts';
import type { EntryFailure } from '../../components/entry/index.ts';
import { waitingText } from '../../components/entry/preview.ts';
import { useDryRun } from '../../components/entry/usePreview.ts';
import { serverText } from '../../dates.ts';
import { applyOperations } from '../fluent/changes.ts';
import type { Assignment } from '../project/project.ts';
import { handedOverSaid, handoverPlan, moveLines, receiverOptions, refusalText, resultLines, stakeholderLine } from './handover.ts';
import type { HandoverPerson, HandoverSource } from './handover.ts';
import './handover.css';

export const PLAN_CHANGED = 'The project changed since this preview. Nothing was saved. It was read again: check what moves, then hand over again.';

interface FormProps { projectId: string; leaver: { id: string; name: string }; source: HandoverSource; people: readonly HandoverPerson[]; onClose: () => void }

function HandoverForm({ projectId, leaver, source: live, people, onClose }: FormProps) {
  const selectId = useId();
  const [receiverId, setReceiverId] = useState('');
  const [attempt, setAttempt] = useState(0);
  // OWN-D166: what was sent, until it is refused: the page is read again before the dialog closes, and after a lost answer the same must be sent again
  const [sent, setSent] = useState<HandoverSource | null>(null);
  const source = sent ?? live;
  const write = useEntryWrite<string>((error): EntryFailure<string> => {
    if (outcomeUnknown(error)) return entryFailure<string>(error, { noun: 'hand-over', action: 'save' });
    setSent(null);
    setAttempt((now) => now + 1); // refused: the hand-over is asked again, for the project as it is now
    const failure = entryFailure<string>(error, { noun: 'hand-over', action: 'save' });
    return staleAfterRefusal(error) ? { ...failure, message: PLAN_CHANGED, conflict: false } : { ...failure, message: failure.message || Object.values(failure.fields).join(' ') };
  }, onClose);
  const edit = useFormEdit(receiverId !== '', { pending: write.pending, failure: write.failure, onCancel: write.close });
  const options = useMemo(() => receiverOptions(people, source, leaver.id), [people, source, leaver.id]);
  const receiver = people.find((person) => person.id === receiverId);
  const here = source.assignments.some((row) => row.personId === leaver.id);
  const plan = useMemo(() => (receiver ? handoverPlan(source, leaver.id, receiver.id) : null), [source, leaver.id, receiver]);
  const answer = useDryRun(plan?.operations ?? null, attempt);
  const names = { leaver: leaver.name, receiver: receiver?.name ?? '', leaverKind: people.find((person) => person.id === leaver.id)?.kind ?? '', receiverKind: receiver?.kind ?? '' };
  const ready = answer.state === 'ready' && answer.data.valid ? answer.data : null;
  const refused = answer.state === 'refused' ? refusalText(answer.error.errors, answer.error.detail) : answer.state === 'ready' && !answer.data.valid ? refusalText(answer.data.errors, '') : null;
  const stakeholder = plan ? stakeholderLine(plan, names) : null;
  const dependents = ready ? waitingText(ready.impact?.waitingChanges) : '';
  const save = () => {
    if (plan === null || ready === null || write.pending) return;
    setSent(source);
    void write.run('save', () => applyOperations(plan.operations, ready.previewHash), handedOverSaid(names.leaver, names.receiver), 'toast-handover');
  };
  return (
    <form className="entry-form handover-form" data-testid="project-handoverform" noValidate onFocus={edit.onFocus} onSubmit={(event) => { event.preventDefault(); save(); }}>
      <p className="entry-line" data-testid="project-handover-from">From <strong>{leaver.name}</strong>, on this project only.</p>
      {here ? (
        <>
          <label htmlFor={selectId}>Hand over to</label>
          <select id={selectId} data-testid="project-handover-receiver" value={receiverId} onChange={(event) => { write.failure?.waiting?.stop(); setSent(null); setReceiverId(event.target.value); }}>
            <option value="">{options.length === 0 ? 'No one to hand over to' : 'Choose…'}</option>
            {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
          <p className="muted entry-line" data-testid="project-handover-hint">Everything moves at once when you save: there is no date from which it counts. Tasks and milestones have no owner, so none moves.</p>
        </>
      ) : <p role="alert" className="field-error" data-testid="project-handover-gone">{leaver.name} is no longer on this project. There is nothing to hand over.</p>}
      {plan ? (
        <>
          <h3 className="handover-heading">What moves</h3>
          <ul className="handover-list" data-testid="project-handover-moves">
            {moveLines(plan, names).map((line) => <li key={line.key} data-testid={`project-handover-move-${line.key}`}>{line.text}</li>)}
          </ul>
          <CutLine text={plan.cut} testId="project-handover-cut" />
          {stakeholder ? <p className="entry-dependents" data-testid="project-handover-stakeholder">{stakeholder}</p> : null}
          <h3 className="handover-heading">What it does to the plan</h3>
          <div role="status" className="handover-result" data-testid="project-handover-result" data-state={refused ? 'refused' : answer.state}>
            {ready ? <ul className="handover-list">{resultLines(ready, projectId, receiverId, names.receiver).map((line) => <li key={line.key} data-testid={`project-handover-result-${line.key}`}>{line.text}</li>)}</ul> : null}
            {dependents ? <p className="entry-dependents" data-testid="project-handover-dependents">{dependents}</p> : null}
            {refused ? <p className="field-error" data-testid="project-handover-refused">Nothing can be handed over: the server refuses it. {refused}</p> : null}
            {answer.state === 'waiting' ? <p className="muted">Working out the End date and the load…</p> : null}
            {answer.state === 'limited' ? <p>Too many requests in the last minute. This is asked again by itself, within a minute. Nothing can be handed over until it is answered.</p> : null}
            {answer.state === 'failed' ? <p><span className="field-error">What this does to the End date and the load could not be read. Nothing can be handed over until it is.</span> <Button size="sm" testId="project-handover-retry" onClick={() => setAttempt((now) => now + 1)}>Try again</Button></p> : null}
          </div>
        </>
      ) : null}
      {write.failure && write.failure.message ? <p role="alert" className="field-error entry-form-error" data-testid="project-handoverform-error">{serverText(write.failure.message)}</p> : null}
      {write.failure?.waiting ? <WaitingLine seconds={write.failure.waiting.seconds} testId="project-handoverform-retrying" /> : null}
      <div className="dialog-actions">
        <Button testId="project-handoverform-cancel" onClick={edit.cancel} disabled={write.pending && write.failure === null}>Cancel</Button>
        <Button type="submit" variant="primary" testId="project-handoverform-save" disabled={plan === null || ready === null || write.pending}>{write.pending ? 'Handing over…' : 'Hand over'}</Button>
      </div>
    </form>
  );
}

/** `assignments` and `dependencies` are the project's as the page holds them now: after a refusal they are read again and the hand-over is judged against them. */
export function HandoverDialog({ projectId, assignment, name, assignments, dependencies, onClose }: { projectId: string; assignment: Assignment; name: string; assignments: HandoverSource['assignments']; dependencies: HandoverSource['dependencies']; onClose: () => void }) {
  const people = usePeopleOptions();
  const source = useMemo(() => ({ assignments, dependencies }), [assignments, dependencies]);
  // two dialogs, not one that changes: the form opens anew, so the keyboard starts on its first field
  return people.data ? (
    <Dialog key="form" open title="Hand over" testId="dialog-handover" onClose={onClose}>
      <HandoverForm projectId={projectId} leaver={{ id: assignment.personId, name }} source={source} people={people.data} onClose={onClose} />
    </Dialog>
  ) : (
    <Dialog key="loading" open title="Hand over" testId="dialog-handover" onClose={onClose}>
      {people.isError ? <ErrorState area="project-handover" error={people.error} onRetry={() => void people.refetch()} /> : <LoadingState area="project-handover" rows={3} label="Loading the people" />}
      <div className="dialog-actions"><Button testId="project-handover-close" onClick={onClose}>Close</Button></div>
    </Dialog>
  );
}
