// OWN-D112 (UI-340, UI-343, P03-AC-21, P03-AC-28): the dialogs that change a project's status and its closure, opened from the Projects screen, Home
// and, OWN-D115, the project page (from `StatusDialog.tsx`, which explains the statuses). They take only a project key.
// The status one says what the new status means and what it would do to this project now (the words of the OWN-D84 dialog, from the server's dry run)
// before anything is saved; one that closes the project also asks for the day and an outcome note.
import { useState } from 'react';
import { transitionAllowed, isClosedLifecycle } from '@pp/engine/internal';
import { Button, Dialog, ErrorState, LoadingState } from '../../components/index.ts';
import { EntryForm, useEntryWrite } from '../../components/entry/index.ts';
import type { FormField, PreviewOp } from '../../components/entry/index.ts';
import { usePreviewAnswer } from '../../components/entry/usePreview.ts';
import { useSettings, useToday } from '../../api/queries.ts';
import { serverText } from '../../dates.ts';
import { useProject, useProjectSizing } from './queries.ts';
import type { ProjectBundle } from './queries.ts';
import type { Sizing } from './project.ts';
import { closeDate, closeValues, closurePatch, dateLabel, readCloseDate, statusFailure, statusPatch, statusPreview, statusWords, validateClose } from './statusForm.ts';
import type { CloseField, CloseValues, Dates } from './statusForm.ts';
import { saveStatus } from './statusWrites.ts';
import { NO_FOLLOW_UPS, followFields, followInitial, followOperations, followSaid } from '../fluent/followUps.ts';
import type { FollowUps, FollowValues } from '../fluent/followUps.ts';
import { useFollowUps } from '../fluent/reads.ts';
import { closureSentence, endSentences, loadSentence, meaning, pendingText, statusName, warningSentences } from './statusInfo.ts';
import type { Status } from './statusInfo.ts';

const NO_VALUES: CloseValues = { date: '', outcome: '' };
/** R3-FLUENT (UI-706): the form of a closing status also lists what is left open. */
type StatusValues = CloseValues & FollowValues;

interface Loaded { bundle: ProjectBundle; sizing: Sizing; dates: Dates; followUps: FollowUps }

/** The project, its figures and today, and, before it is closed (`closing`), what waits on it: the dialog says nothing about a project it has not read. */
function useLoaded(projectKey: string, closing = false): { loaded: Loaded | null; error: unknown; readAgain: () => void } {
  const project = useProject(projectKey);
  const sizing = useProjectSizing(projectKey, true);
  const today = useToday();
  const settings = useSettings();
  const followUps = useFollowUps(closing && project.data ? { kind: 'project', id: project.data.project.id } : null);
  const queries = [project, sizing, today, settings, followUps];
  const failed = queries.find((query) => query.isError && query.data === undefined);
  const loaded = project.data && sizing.data && today.data && settings.data && (!closing || followUps.data)
    ? { followUps: followUps.data ?? NO_FOLLOW_UPS, bundle: project.data, sizing: sizing.data, dates: { today: today.data, fiscalYearStartMonth: settings.data.fiscalYearStartMonth } }
    : null;
  return { loaded, error: failed?.error ?? null, readAgain: () => { for (const query of queries) if (query.isError) void query.refetch(); } };
}

function Waiting({ title, testId, error, readAgain, onClose }: { title: string; testId: string; error: unknown; readAgain: () => void; onClose: () => void }) {
  return (
    <Dialog open title={title} testId={testId} onClose={onClose}>
      {error === null ? <LoadingState area="project-status" rows={3} label="Loading the project" /> : <ErrorState area="project-status" error={error} onRetry={readAgain} />}
      <div className="dialog-actions"><Button testId={`${testId}-close`} onClick={onClose}>Close</Button></div>
    </Dialog>
  );
}

function Effect({ to, operations, bundle, sizing, date }: { to: Status; operations: PreviewOp[] | null; bundle: ProjectBundle; sizing: Sizing; date: string }) {
  const { project } = bundle;
  const answer = usePreviewAnswer(operations);
  const data = answer.state === 'ready' ? answer.data : null;
  const closure = closureSentence(project, to);
  const lines = data?.valid && data.impact ? [
    ...endSentences(data.impact, project, to, sizing),
    loadSentence(data.impact.load.changedCells),
    ...(closure === null ? [] : [closure]),
    ...warningSentences(data.warnings, bundle, date),
  ] : null;
  return (
    <div role="status" className="project-status-effect" data-testid="project-statusform-effect">
      {lines ? <ul>{lines.map((line) => <li key={line}>{line}</li>)}</ul>
        : data !== null && !data.valid ? <p className="field-error">This cannot be saved: {[...new Set(data.errors.map((error) => serverText(error.message)))].join(' ')}</p>
          : operations === null ? null
            : <p className="muted">{pendingText(answer)}</p>}
    </div>
  );
}

const closeFields = <V extends CloseValues>(to: Status): readonly FormField<V>[] => [
  { name: 'date', label: dateLabel(to), kind: 'date' },
  { name: 'outcome', label: 'Outcome', kind: 'textarea', optional: true, hint: to === 'complete' ? 'What came of it.' : 'Why.' },
];

function StatusForm({ to, live, onClose }: { to: Status; live: Loaded; onClose: () => void }) {
  // the project as it was when the dialog opened: a re-read behind it must not let a save pass over someone else's change without a word. Once the server
  // has said so, the form goes on from the latest version with what was entered.
  const [opened] = useState(live);
  const [rebased, setRebased] = useState(false);
  const { bundle, sizing, dates, followUps } = rebased ? live : opened;
  const { project } = bundle;
  const from = opened.bundle.project.lifecycle;
  const closing = isClosedLifecycle(to);
  const delivered = to === 'complete';
  const [initial] = useState<StatusValues>(() => ({ ...(closing ? closeValues(project, dates.today) : NO_VALUES), ...followInitial(followUps, delivered) }));
  const [values, setValues] = useState(initial);
  const write = useEntryWrite<CloseField>((error) => {
    const failure = statusFailure(error, from, to);
    if (failure.conflict) setRebased(true);
    return failure;
  }, onClose);
  const words = statusWords(from, to);
  const date = closing ? closeDate(values.date, dates) : null;
  const ready = !closing || validateClose({ ...values, outcome: '' }, project, to, dates).date === undefined;
  const possible = project.lifecycle !== to && transitionAllowed(project.lifecycle, to);
  const own = ready ? statusPreview(project, to, date) : null;
  return (
    <Dialog open title={words.title} testId="dialog-project-statuschange" onClose={write.close}>
      <EntryForm<StatusValues>
        testId="project-statusform"
        today={dates.today}
        fields={closing ? [...closeFields<StatusValues>(to), ...followFields<StatusValues>(followUps, delivered)] : []}
        initial={initial}
        validate={(next) => (closing ? validateClose(next, project, to, dates) : {})}
        read={(field, next) => (field === 'date' ? readCloseDate(next.date, dates) : null)}
        onValues={setValues}
        saveLabel={words.save}
        blockSave={!possible}
        pending={write.pending}
        failure={write.failure}
        onCancel={write.close}
        onSubmit={(next) => {
          const follow = followOperations(followUps, next);
          void write.run('save', () => saveStatus(project, statusPatch(to, closing ? next : null, dates), follow), `${project.title} is now ${statusName(to)}. ${followSaid(follow)}`.trim(), 'toast-project-status');
        }}
      >
        <p className="entry-line" data-testid="project-statusform-change"><strong>{project.title}</strong>: {statusName(project.lifecycle)} → {statusName(to)}</p>
        {possible ? null : <p className="entry-line field-error" data-testid="project-statusform-moved">It is {statusName(project.lifecycle)} now, so there is nothing to save here.</p>}
        <p className="entry-line">{meaning(to, project.type).join(' ')}</p>
        <Effect to={to} operations={own === null ? null : [...own, ...followOperations(followUps, values)]} bundle={bundle} sizing={sizing} date={date ?? dates.today} />
      </EntryForm>
    </Dialog>
  );
}

/** A status chosen from the menu of project `projectKey`. */
export function StatusChangeDialog({ projectKey, title, to, onClose }: { projectKey: string; title: string; to: Status; onClose: () => void }) {
  const { loaded, error, readAgain } = useLoaded(projectKey, isClosedLifecycle(to));
  if (loaded === null) return <Waiting title={`${title}: ${statusName(to)}`} testId="dialog-project-statuschange" error={error} readAgain={readAgain} onClose={onClose} />;
  return <StatusForm to={to} live={loaded} onClose={onClose} />;
}

// ---- UI-343: the closure of a project that is closed ----

function ClosureForm({ live, onClose }: { live: Loaded; onClose: () => void }) {
  const [opened] = useState(live);
  const [rebased, setRebased] = useState(false);
  const { bundle: { project }, dates } = rebased ? live : opened;
  const kind = project.lifecycle;
  const [initial] = useState<CloseValues>(() => ({ date: closeValues(project, project.closure?.date ?? dates.today).date, outcome: project.closure?.outcome ?? '' }));
  const write = useEntryWrite<CloseField>((error) => {
    const failure = statusFailure(error, kind, kind);
    if (failure.conflict) setRebased(true);
    return failure;
  }, onClose);
  return (
    <Dialog open title={project.closure ? 'Edit closure' : 'Record closure'} testId="dialog-project-closure" onClose={write.close}>
      <EntryForm<CloseValues>
        testId="project-closureform"
        today={dates.today}
        fields={closeFields(kind)}
        initial={initial}
        validate={(next) => validateClose(next, project, kind, dates)}
        read={(field, next) => (field === 'date' ? readCloseDate(next.date, dates) : null)}
        preview={{ projectId: project.id, operations: (next) => { const patch = closurePatch(project, { ...next, outcome: project.closure?.outcome ?? '' }, dates); return patch.closure ? [{ op: 'update' as const, entity: 'projects' as const, id: project.id, expectedVersion: project.version, data: { ...patch } }] : null; } }}
        pending={write.pending}
        failure={write.failure}
        onCancel={write.close}
        onSubmit={(next) => {
          const patch = closurePatch(project, next, dates);
          if (patch.closure === undefined) { write.close(); return; }
          void write.run('save', () => saveStatus(project, patch), `Closure of ${project.title} saved.`, 'toast-project-closure');
        }}
      >
        <p className="entry-line"><strong>{project.title}</strong>: {statusName(kind)}</p>
      </EntryForm>
    </Dialog>
  );
}

export function ClosureDialog({ projectKey, onClose }: { projectKey: string; onClose: () => void }) {
  const { loaded, error, readAgain } = useLoaded(projectKey);
  if (loaded === null) return <Waiting title="Closure" testId="dialog-project-closure" error={error} readAgain={readAgain} onClose={onClose} />;
  return <ClosureForm live={loaded} onClose={onClose} />;
}
