// R4-SPLIT (OWN-D152, OWN-D155, OWN-D157, UI-710): "Split…" of the project page. A title, a key and a start date for the new project; the milestones,
// deadlines and tasks that go are ticked (no date); the people are ticked already, to confirm. Under them the dialog says what moves and, from the server's
// dry run of the same change set, what the split does to both End dates. Nothing is saved before that answer is on screen. One save is one `changes.apply`:
// everything or nothing, one toast with Undo and a link to the new project (OWN-D139).
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { api, unwrapRead } from '../../api/client';
import { all, useGoalOptions, useSettings, useToday } from '../../api/queries.ts';
import { Button, Dialog, ErrorState, LoadingState } from '../../components/index.ts';
import { CutLine, EntryForm, entryFailure, outcomeUnknown, secretErrors, staleAfterRefusal, useEntryWrite } from '../../components/entry/index.ts';
import type { CustomControl, EntryFailure, FormField } from '../../components/entry/index.ts';
import { waitingText } from '../../components/entry/preview.ts';
import { useDryRun } from '../../components/entry/usePreview.ts';
import { formatDate } from '../../dates.ts';
import { applyOperations } from '../fluent/changes.ts';
import { NO_KEYS, useTakenKeys } from '../fluent/reads.ts';
import { allocationText } from '../project/assignmentForm.ts';
import { useProjectSizing } from '../project/queries.ts';
import { effort, milestoneLabel, milestoneOrder } from '../project/project.ts';
import type { Milestone, Task, UnitContext } from '../project/project.ts';
import { settleNew } from '../projects/newProjectForm.ts';
import type { NewValues } from '../projects/newProjectForm.ts';
import { archivedGoalsText, blockedItems, freeKey, movedItems, moveLines, peopleRows, readStart, resultLines, scopeLines, splitPlan, splitRefusal, splitSaid, splitValues, tick, tooMany, validateSplit } from './split.ts';
import type { Incoming, Now, SplitField, SplitSource, SplitValues } from './split.ts';
import './split.css';

export const PLAN_CHANGED = 'The project changed since this preview. Nothing was split. It was read again: check what moves, then split again.';

/** The dependencies of any project that name a milestone of this one as their target, with the title of their project. Kept while the dialog is open only. */
function useIncoming(projectId: string) {
  return useQuery({
    queryKey: ['split-incoming', projectId],
    gcTime: 0,
    queryFn: async (): Promise<Incoming[]> => {
      const rows = await all((cursor) => unwrapRead(() => api.GET('/dependencies', { params: { query: { targetProjectId: projectId, limit: 200, ...cursor } } })));
      const named = rows.flatMap((row) => (row.target !== null && 'milestoneId' in row.target && typeof row.target.milestoneId === 'string' ? [{ row, target: { projectId, milestoneId: row.target.milestoneId } }] : []));
      const others = [...new Set(named.map(({ row }) => row.projectId).filter((id) => id !== projectId))];
      const titles = new Map(await Promise.all(others.map(async (id) => [id, (await unwrapRead(() => api.GET('/projects/{projectRef}', { params: { path: { projectRef: id }, query: {} } }))).data.title] as const)));
      return named.map(({ row, target }) => ({ id: row.id, version: row.version, title: row.title, projectId: row.projectId, project: titles.get(row.projectId) ?? null, target }));
    },
  });
}

const FIELD_NAME: Readonly<Partial<Record<SplitField, string>>> = { title: 'title', key: 'key', startDate: 'start date' };

const STATUS: Readonly<Record<string, string>> = { 'not-started': 'Not started', 'in-progress': 'In progress', done: 'Done' };

/** `blocked` (OWN-D166): what keeps a milestone from moving, by its id, said before anything is asked of the server. */
interface ItemsProps { control: CustomControl; source: SplitSource; units: UnitContext; pinned: ReadonlyMap<string, string[]>; blocked: ReadonlyMap<string, string[]> }

/** The tick list: each milestone with the tasks that lead to it under it, then the tasks with no milestone, then the deadlines. A list, not a table: every value is on screen at every width. */
function Items({ control, source, units, pinned, blocked }: ItemsProps) {
  const going = movedItems(source, control.value);
  const ticked = new Set([...going.milestones.map((m) => m.id), ...going.tasks.map((task) => task.id)]);
  const milestones = milestoneOrder(source.milestones.filter((m) => m.kind === 'milestone'));
  const deadlines = source.milestones.filter((m) => m.kind === 'deadline');
  const known = new Set(milestones.map((m) => m.id));
  const free = source.tasks.filter((task) => task.milestoneId === null || !known.has(task.milestoneId));
  const firstId = milestones[0]?.id ?? free[0]?.id ?? deadlines[0]?.id;
  const box = (id: string, label: string, about: string, held: boolean) => {
    const inputId = id === firstId ? control.id : `${control.id}-${id}`; // the form puts the keyboard on the first box when nothing is ticked
    const refused = pinned.get(`item:${id}`) ?? [];
    return (
      <div className="split-item" data-testid={`project-split-item-${id}`}>
        <input id={inputId} type="checkbox" data-testid={`project-split-check-${id}`} checked={ticked.has(id)} disabled={held} aria-describedby={`${control.id}-about-${id}`} onChange={(event) => control.onChange(tick(source, control.value, id, event.target.checked))} />
        <div className="split-item-body">
          <label htmlFor={inputId}>{label}</label>
          <div id={`${control.id}-about-${id}`}>
            <span className="muted">{about}{held ? ' · goes with its milestone' : ''}</span>
            {(blocked.get(id) ?? []).map((line) => <p key={line} className="field-error" data-testid={`project-split-blocked-${id}`}>{line}</p>)}
            {refused.map((line) => <p key={line} className="field-error" data-testid={`project-split-refused-${id}`}>The server refuses this: {line}</p>)}
          </div>
        </div>
      </div>
    );
  };
  const aboutMilestone = (m: Milestone): string => [m.date === null ? 'no date' : formatDate(m.date), m.status === 'done' ? 'Done' : null, m.kind === 'deadline' && m.deadlineType ? `${m.deadlineType} deadline` : null].filter(Boolean).join(' · ');
  const aboutTask = (task: Task): string => [task.effortDays === null ? 'no days' : effort(task.effortDays, units), STATUS[task.status] ?? task.status].join(' · ');
  const taskRow = (task: Task, held: boolean) => <li key={task.id}>{box(task.id, task.name, aboutTask(task), held)}</li>;
  return (
    <div className="split-items">
      {milestones.length + free.length + deadlines.length === 0 ? <span className="muted">This project has no milestone and no task: there is nothing to split off.</span> : null}
      {milestones.length > 0 ? (
        <ul className="split-list" aria-label="Milestones, each with its tasks">
          {milestones.map((m) => {
            const own = source.tasks.filter((task) => task.milestoneId === m.id);
            return (
              <li key={m.id}>
                {box(m.id, milestoneLabel(m), `Milestone · ${aboutMilestone(m)} · ${own.length === 0 ? 'no tasks' : own.length === 1 ? '1 task' : `${own.length} tasks`}`, false)}
                {own.length > 0 ? <ul className="split-list split-sub" aria-label={`Tasks of ${milestoneLabel(m)}`}>{own.map((task) => taskRow(task, ticked.has(m.id)))}</ul> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {free.length > 0 ? (
        <>
          <p className="split-group" id={`${control.id}-free`}>Tasks with no milestone</p>
          <ul className="split-list" aria-labelledby={`${control.id}-free`}>{free.map((task) => taskRow(task, false))}</ul>
        </>
      ) : null}
      {deadlines.length > 0 ? (
        <>
          <p className="split-group" id={`${control.id}-deadlines`}>Deadlines</p>
          <ul className="split-list" aria-labelledby={`${control.id}-deadlines`}>{deadlines.map((m) => <li key={m.id}>{box(m.id, m.name, `Deadline · ${aboutMilestone(m)}`, false)}</li>)}</ul>
        </>
      ) : null}
    </div>
  );
}

function People({ control, source, pinned }: { control: CustomControl; source: SplitSource; pinned: ReadonlyMap<string, string[]> }) {
  const rows = peopleRows(source);
  const ticked = new Set(control.value.split(',').filter((id) => id !== ''));
  return (
    <div className="split-items">
      {rows.length === 0 ? <span className="muted">No one is on this project.</span> : null}
      <ul className="split-list" aria-label="People on this project">
        {rows.map((row, at) => {
          const inputId = at === 0 ? control.id : `${control.id}-${row.personId}`;
          const person = source.people.get(row.personId);
          const refused = pinned.get(`person:${row.personId}`) ?? [];
          return (
            <li key={row.id}>
              <div className="split-item" data-testid={`project-split-person-${row.personId}`}>
                <input id={inputId} type="checkbox" data-testid={`project-split-personcheck-${row.personId}`} checked={ticked.has(row.personId)} aria-describedby={`${control.id}-about-${row.personId}`}
                  onChange={(event) => { const next = new Set(ticked); if (event.target.checked) next.add(row.personId); else next.delete(row.personId); control.onChange([...next].join(',')); }} />
                <div className="split-item-body">
                  <label htmlFor={inputId}>{person?.name ?? 'Person'}</label>
                  <div id={`${control.id}-about-${row.personId}`}>
                    <span className="muted">{[row.allocationPercent === null ? 'no allocation' : allocationText(row.allocationPercent), row.role ?? 'no role', person?.kind === 'stakeholder' ? 'stakeholder' : null].filter(Boolean).join(' · ')}</span>
                    {refused.map((line) => <p key={line} className="field-error" data-testid={`project-split-personrefused-${row.personId}`}>The server refuses this: {line}</p>)}
                  </div>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

interface FormProps { source: SplitSource; incoming: readonly Incoming[]; /** What the server says of the project's schedule now. */ now: Now; units: UnitContext; dates: { today: string; fiscalYearStartMonth: number }; archivedGoals: ReadonlySet<string>; taken: ReadonlySet<string>; onReread: () => void; onClose: () => void }

function SplitForm({ source: live, incoming: liveIncoming, now: liveNow, units, dates, archivedGoals, taken, onReread, onClose }: FormProps) {
  const navigate = useNavigate();
  // OWN-D166: what was sent, until it is refused: the page is read again before the dialog closes, and after a lost answer the same must be sent again
  const [sent, setSent] = useState<Pick<FormProps, 'source' | 'incoming' | 'now'> | null>(null);
  const { source, incoming, now } = sent ?? { source: live, incoming: liveIncoming, now: liveNow };
  const [initial] = useState(() => splitValues(live, taken));
  const [values, setValues] = useState(initial);
  const [attempt, setAttempt] = useState(0);
  const write = useEntryWrite<SplitField>((error): EntryFailure<SplitField> => {
    if (outcomeUnknown(error)) return entryFailure<SplitField>(error, { noun: 'split', action: 'save' });
    setSent(null);
    setAttempt((now) => now + 1); // refused: the split is asked again, for the project as it is now
    const failure = entryFailure<SplitField>(error, { noun: 'split', action: 'save' });
    return staleAfterRefusal(error) ? { ...failure, message: PLAN_CHANGED, conflict: false } : { ...failure, message: failure.message || Object.values(failure.fields).join(' ') };
  }, onClose);
  // OWN-D126, OWN-D166: the form marks text shaped like a secret and holds Save; nothing is asked of the server with it either
  const wrong = Object.keys(validateSplit(values, dates, source)).length > 0 || Object.keys(secretErrors(['title', 'key', 'startDate'], {}, values)).length > 0;
  const plan = useMemo(() => (wrong ? null : splitPlan(source, incoming, values, dates, archivedGoals)), [wrong, source, incoming, values, dates, archivedGoals]);
  const over = plan ? tooMany(plan.operations) : null;
  const blocked = useMemo(() => (plan ? blockedItems(plan) : new Map<string, string[]>()), [plan]);
  const answer = useDryRun(plan && over === null && blocked.size === 0 ? plan.operations : null, attempt);
  const refusal = plan === null ? null
    : answer.state === 'refused' ? splitRefusal(answer.error.errors as { code: string; message: string; path: string }[] | undefined, answer.error.detail, plan)
      : answer.state === 'ready' && !answer.data.valid ? splitRefusal(answer.data.errors, '', plan) : null;
  const ready = answer.state === 'ready' && answer.data.valid ? answer.data : null;
  // OWN-D166: a new refusal is said before what the last save was told; that a save may have been made is said with it, and a wait is over first
  const failure = refusal === null || write.failure?.waiting ? write.failure ?? refusal?.failure ?? null
    : write.failure !== null && outcomeUnknown(write.error) ? { ...refusal.failure, message: `${write.failure.message} ${refusal.failure.message}`.trim() } : refusal.failure;
  const pinned = refusal?.pinned ?? new Map<string, string[]>();
  const title = values.title.trim();
  const left = source.project.goalIds.filter((id) => archivedGoals.has(id)).length;
  const scope = plan ? scopeLines(source, plan, units, title) : null;
  const dependents = ready ? waitingText(ready.impact?.waitingChanges) : '';
  const fields: readonly FormField<SplitValues>[] = [
    { name: 'title', label: 'Title of the new project' },
    { name: 'key', label: 'Key', hint: 'The short name in the address of its page. It follows the title until you type one.' },
    { name: 'startDate', label: 'Start date of the new project', kind: 'date' },
    { name: 'moved', label: 'What moves to the new project', kind: 'custom', hint: 'Tick the milestones, deadlines and tasks that go. A milestone takes its tasks with it. What is done can move and stays done.', render: (control) => <Items control={control} source={source} units={units} pinned={pinned} blocked={blocked} /> },
    { name: 'people', label: 'People on the new project', kind: 'custom', optional: true, hint: `A ticked person is put on the new project with the same allocation and role, and stays on "${source.project.title}" too: an allocation is per project, so both count until you change one.`, render: (control) => <People control={control} source={source} pinned={pinned} /> },
  ];
  return (
    <EntryForm<SplitValues>
      testId="project-splitform"
      today={dates.today}
      fields={fields}
      initial={initial}
      settle={(next, changed) => { const { title: nextTitle, key, keyTyped } = settleNew({ ...next, type: 'work', finishDate: '', groupId: '', goalIds: '', summary: '' } as NewValues, changed); return { ...next, title: nextTitle, key: keyTyped === '' && changed !== 'key' ? freeKey(key, taken) : key, keyTyped }; }}
      onValues={(next) => { setSent(null); setValues(next); }}
      validate={(next) => validateSplit(next, dates, source)}
      read={(field, next) => (field === 'startDate' ? readStart(next, dates) : null)}
      saveLabel="Split the project"
      blockSave={plan !== null && (over !== null || ready === null)}
      pending={write.pending}
      failure={failure}
      onCancel={write.close}
      onSubmit={(next) => {
        const made = splitPlan(source, incoming, next, dates, archivedGoals);
        if (ready === null) return;
        setSent({ source, incoming, now });
        const key = next.key.trim();
        void write.run('save', async () => ({ ...(await applyOperations(made.operations, ready.previewHash)), open: { href: `/projects/${key}`, go: () => void navigate(`/projects/${key}`) } }), splitSaid(made, next.title), 'toast-split');
      }}
    >
      {over ? <p role="alert" className="field-error" data-testid="project-split-toomany">{over}</p> : null}
      {plan && over === null ? (
        <>
          <h3 className="split-heading">What moves</h3>
          <ul className="split-lines" data-testid="project-split-moves">{moveLines(source, plan).map((line) => <li key={line.key} data-testid={`project-split-move-${line.key}`}>{line.text}</li>)}</ul>
          <CutLine text={plan.cut} testId="project-split-cut" />
          <h3 className="split-heading">Scope afterwards</h3>
          <ul className="split-lines" data-testid="project-split-scope">
            <li data-testid="project-split-scope-original">{scope?.original}</li>
            <li data-testid="project-split-scope-new">{scope?.made}</li>
          </ul>
          <h3 className="split-heading">What it does to the plan</h3>
          <div role="status" className="split-result" data-testid="project-split-result" data-state={blocked.size > 0 ? 'blocked' : refusal ? 'refused' : answer.state}>
            {blocked.size > 0 ? <p className="field-error" data-testid="project-split-blocked">Nothing can be split yet: see the {blocked.size === 1 ? 'milestone' : 'milestones'} marked in the list.</p> : null}
            {ready ? <ul className="split-lines">{resultLines(ready, source, plan, title, now).map((line) => <li key={line.key} data-testid={`project-split-result-${line.key.replace(/-.*/, '')}`}>{line.text}</li>)}</ul> : null}
            {dependents ? <p className="entry-dependents" data-testid="project-split-dependents">{dependents}</p> : null}
            {refusal ? (
              <>
                {(Object.keys(refusal.failure.fields) as SplitField[]).map((name) => (
                  <p key={name} data-testid={`project-split-refusedfield-${name}`}>
                    <span className="field-error">The {FIELD_NAME[name] ?? name}: {refusal.failure.fields[name]}</span>{' '}
                    <Button size="sm" testId={`project-split-goto-${name}`} onClick={(event) => event.currentTarget.form?.querySelector<HTMLElement>(`[data-testid="project-splitform-${name}"]`)?.focus()}>Go to the {FIELD_NAME[name] ?? name}</Button>
                  </p>
                ))}
                <p className="field-error" data-testid="project-split-refused">Nothing can be split: the server refuses it. The reason is said above{refusal.pinned.size > 0 ? ' and at what it names' : ''}.</p>
                {plan.dependencies.flatMap((d) => (pinned.get(`dependency:${d.id}`) ?? []).map((line) => <p key={`${d.id} ${line}`} className="field-error" data-testid={`project-split-refused-${d.id}`}>The server refuses the dependency &quot;{d.title}&quot;: {line}</p>))}
                {plan.repointed.flatMap((d) => (pinned.get(`incoming:${d.id}`) ?? []).map((line) => <p key={`${d.id} ${line}`} className="field-error" data-testid={`project-split-refused-${d.id}`}>The server refuses the dependency &quot;{d.title}&quot;{d.project === null ? '' : ` of ${d.project}`}: {line}</p>))}
                <p><Button size="sm" testId="project-split-reread" onClick={() => { setSent(null); onReread(); setAttempt((now) => now + 1); }}>Read again</Button> <span className="muted">Reads who waits on this project again and asks the server once more.</span></p>
              </>
            ) : null}
            {answer.state === 'waiting' ? <p className="muted">Working out both End dates…</p> : null}
            {answer.state === 'limited' ? <p>Too many requests in the last minute. This is asked again by itself, within a minute. Nothing can be split until it is answered.</p> : null}
            {answer.state === 'failed' ? <p><span className="field-error">What this does to the End dates could not be read. Nothing can be split until it is.</span> <Button size="sm" testId="project-split-retry" onClick={() => setAttempt((now) => now + 1)}>Try again</Button></p> : null}
          </div>
          <p className="muted entry-line" data-testid="project-split-undo">One Undo takes the whole split back, as long as nothing it touched has been changed since.</p>
        </>
      ) : <p className="muted entry-line" data-testid="project-split-about">{`"${source.project.title}" keeps its key, title, Epic and history. The new project gets the same group, goals and tags${left === 0 ? '' : `, without ${archivedGoalsText(left)}`}. Nothing is split at a date: only what you tick moves.`}</p>}
    </EntryForm>
  );
}

/** `source` is the project as the page holds it now: after a refusal it is read again and the split is judged against it. */
export function SplitDialog({ source, units, onClose }: { source: SplitSource; units: UnitContext; onClose: () => void }) {
  const incoming = useIncoming(source.project.id);
  const sizing = useProjectSizing(source.project.key, true);
  const goals = useGoalOptions();
  const keys = useTakenKeys(); // when it cannot be read the key is proposed as it is, and the server has the last word
  const today = useToday();
  const settings = useSettings();
  const queries = [incoming, goals, today, settings, sizing];
  const failed = queries.find((query) => query.isError && query.data === undefined);
  const archivedGoals = useMemo(() => new Set((goals.data ?? []).filter((goal) => goal.archived).map((goal) => goal.id)), [goals.data]);
  const dates = useMemo(() => (today.data && settings.data ? { today: today.data, fiscalYearStartMonth: settings.data.fiscalYearStartMonth } : null), [today.data, settings.data]);
  // two dialogs, not one that changes: the form opens anew, so the keyboard starts on its first field. OWN-D170: `isFetched`, not `isPending`: a read of the keys that
  // failed is pending again whenever the page is read again, and the open form would go with what was typed
  return incoming.data && goals.data && dates && sizing.data && keys.isFetched ? (
    <Dialog key="form" open title="Split project" testId="dialog-split" onClose={onClose}>
      <SplitForm source={source} incoming={incoming.data} now={sizing.data.schedule} units={units} dates={dates} archivedGoals={archivedGoals} taken={keys.data ?? NO_KEYS} onReread={() => void incoming.refetch()} onClose={onClose} />
    </Dialog>
  ) : (
    <Dialog key="loading" open title="Split project" testId="dialog-split" onClose={onClose}>
      {failed ? <ErrorState area="project-split" error={failed.error} onRetry={() => { for (const query of queries) if (query.isError) void query.refetch(); }} /> : <LoadingState area="project-split" rows={3} label="Loading the project's items" />}
      <div className="dialog-actions"><Button testId="project-split-close" onClick={onClose}>Close</Button></div>
    </Dialog>
  );
}
