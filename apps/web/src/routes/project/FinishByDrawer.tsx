// R3-ASSIST (OWN-D145, UI-364): the finish-by drawer: "What would it take to finish by this date?", answered three ways by the server (`plan.finishBy`).
// The date field always opens empty and no deadline is offered. Everyone who may read the project may ask. The owner and a planner can apply less scope and an
// earlier start: the server's preview first, then one change set with Undo. More people is never applied here: the planner chooses who.
import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, unwrapRead } from '../../api/client';
import { ApiError } from '../../api/errors.ts';
import { catchUp, failedBehind, heavyTurn } from '../../api/heavy-calls.ts';
import { useSession } from '../../api/queries.ts';
import { Button, Chip, Drawer, ErrorState, LoadingState } from '../../components/index.ts';
import { NOT_A_CREDENTIAL } from '../../components/notACredential.ts';
import { DatePicker, entryFailure, outcomeUnknown, parseDateField, previewText, useQuickWrite } from '../../components/entry/index.ts';
import type { PreviewOp } from '../../components/entry/index.ts';
import { FIX_KEYS, FIX_KEYS_SHOWN, isFixKey, warningSpoken } from '../../components/entry/fieldParse.ts';
import { LIMITED_TEXT, usePreviewAnswer } from '../../components/entry/usePreview.ts';
import { formatDate, serverText } from '../../dates.ts';
import { applyOperations } from '../fluent/changes.ts';
import type { ProjectDrawerProps } from './drawers.tsx';
import { JumpLink } from './JumpLink.tsx';
import { useFieldContext } from './ProjectEdit.tsx';
import { closeToOpener } from './SizeDrawer.tsx';
import { answerCards, applyOperation, endText, questionText } from './finishBy.ts';
import type { AnswerCard, FinishByAnswer } from './finishBy.ts';
import { canCarry, carriedText, carryNotice } from './startCarry.ts';
import { canWriteWaits } from './waitForm.ts';

export const FINISH_BY_OPENER_ID = 'project-finishby-open';
const NOT_READ = 'What this changes could not be worked out. Nothing can be applied until it is.';

/** Read again after every write (`refreshAfterWrite`), so the drawer answers for the plan as it is now. A heavy call: it takes its turn (OWN-D161). `limited`: it waits for the end of a 429. */
function useFinishBy(projectKey: string, date: string | null) {
  const [limited, setLimited] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ['project-finish-by', projectKey, date],
    enabled: date !== null,
    refetchInterval: catchUp,
    retryDelay: 0, // only a 429 is tried again, and its turn comes when the wait is over
    queryFn: async ({ signal }) => {
      await heavyTurn({ signal, onLimited: () => setLimited(date) });
      setLimited(null);
      return (await unwrapRead(() => api.GET('/plan/projects/{projectRef}/finish-by', { params: { path: { projectRef: projectKey }, query: { date: date ?? '' } }, signal }))).data;
    },
  });
  return { query, limited: query.isFetching && date !== null && limited === date };
}

interface Sent { operations: readonly PreviewOp[]; previewHash: string }
/** The second step of an answer: what the change does, from the server's dry run, then Apply or Cancel. */
function ApplyStep({ card, answer, old, bundle, onDone, onCancel }: { card: AnswerCard; answer: FinishByAnswer; old: boolean; bundle: ProjectDrawerProps['bundle']; onDone: () => void; onCancel: () => void }) {
  const { project } = bundle;
  const heading = useRef<HTMLParagraphElement>(null);
  const [attempt, setAttempt] = useState(0);
  // OWN-D171: what was sent and never answered. Apply sends it again as it was, whatever the page has read since, and no other preview takes its place meanwhile
  const [lost, setLost] = useState<Sent | null>(null);
  const operations = lost?.operations ?? applyOperation(card.kind, answer, project);
  const preview = usePreviewAnswer(operations, attempt);
  const write = useQuickWrite((error) => entryFailure(error, { noun: 'project', action: 'save' }).message);
  const data = preview.state === 'ready' ? preview.data : null;
  const start = answer.earlierStart?.possible ? answer.earlierStart.startDate : null;
  const limited = preview.state === 'failed' && preview.limited;
  const busy = write.isBusy('apply');
  useEffect(() => { heading.current?.focus(); }, []);
  const ready: Sent | null = lost ?? (operations === null || data === null || !data.valid || old ? null : { operations, previewHash: data.previewHash });
  const apply = async () => {
    if (ready === null || busy) return;
    let applied = false;
    await write.run('apply', async () => {
      try {
        const written = await applyOperations(ready.operations, ready.previewHash);
        applied = true;
        return { ...written, said: card.kind === 'start' ? carriedText(written.sideEffects, project, start, true) : `Scope saved. ${project.title} finishes by ${formatDate(answer.date)}.` };
      } catch (error) {
        if (outcomeUnknown(error)) setLost(ready);
        else { setLost(null); setAttempt((now) => now + 1); } // refused: what it does is asked again, for the plan as it is now
        throw error;
      }
    }, '', 'toast-finishby');
    if (applied) onDone(); // the page has been read again by now
  };
  const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!busy) onCancel(); } };
  return (
    <div className="finishby-step" role="group" aria-label={`Apply: ${card.title}`} data-testid={`project-finishby-step-${card.kind}`} onKeyDown={onKeyDown}>
      <p ref={heading} tabIndex={-1}><strong>{card.main}.</strong>{lost === null ? ' Nothing is saved yet.' : ''}</p>
      <div role="status" data-testid={`project-finishby-step-${card.kind}-preview`} data-state={limited ? 'limited' : preview.state}>
        {data?.valid ? <><p>{previewText(data, project.id)}</p>{card.kind === 'start' ? <p>{carryNotice(data, project, start, bundle, true)}</p> : null}</> : null}
        {data !== null && !data.valid ? <p className="field-error">This cannot be saved: {[...new Set(data.errors.map((error) => serverText(error.message)))].join(' ')}</p> : null}
        {preview.state === 'waiting' ? <p className="muted">Working out what this changes…</p> : null}
        {limited ? <p>{LIMITED_TEXT} Nothing can be applied until it is answered.</p> : null}
        {preview.state === 'failed' && !limited ? <p><span className="field-error">{NOT_READ}</span> <Button size="sm" testId={`project-finishby-step-${card.kind}-retry`} onClick={() => setAttempt((now) => now + 1)}>Try again</Button></p> : null}
      </div>
      {write.error ? <p role="alert" className="field-error" data-testid={`project-finishby-step-${card.kind}-error`}>{write.error}</p> : null}
      <div className="row-actions">
        <Button variant="primary" size="sm" testId={`project-finishby-step-${card.kind}-save`} disabled={busy || ready === null} onClick={() => void apply()}>{busy ? 'Applying…' : 'Apply'}</Button>
        <Button size="sm" testId={`project-finishby-step-${card.kind}-cancel`} disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

function Answers({ answer, old, bundle, units, canWrite, onClose }: { answer: FinishByAnswer; /** It is being worked out again: nothing is applied on it meanwhile. */ old: boolean; bundle: ProjectDrawerProps['bundle']; units: ProjectDrawerProps['units']; canWrite: boolean; onClose: () => void }) {
  const [step, setStep] = useState<AnswerCard['kind'] | null>(null);
  const question = useRef<HTMLHeadingElement>(null);
  const titles = useId();
  const cards = answerCards(answer, units, canCarry(bundle.project, bundle));
  const cancel = (kind: AnswerCard['kind']) => { setStep(null); setTimeout(() => document.getElementById(`${titles}-${kind}-apply`)?.focus(), 0); };
  return (
    <div data-testid="project-finishby-answer">
      <h3 ref={question} tabIndex={-1} className="project-subtitle" data-testid="project-finishby-question">{questionText(answer.date)}</h3>
      <p role="status" data-testid="project-finishby-end">{endText(answer)}</p>
      {old ? <p className="muted" data-testid="project-finishby-behind">Working it out again for the plan as it is now…</p> : null}
      {cards.map((card) => (
        <section key={card.kind} className="card finishby-card" aria-labelledby={`${titles}-${card.kind}`} data-testid={`project-finishby-${card.kind}`} data-possible={card.possible}>
          <h4 id={`${titles}-${card.kind}`}>{card.title}</h4>
          <p className={card.possible ? 'finishby-main' : undefined}>{card.main}</p>
          {card.lines.map((line) => <p key={line} className="muted">{line}</p>)}
          {!canWrite || !card.possible ? null : step === card.kind ? (
            <ApplyStep card={card} answer={answer} old={old} bundle={bundle} onDone={() => { setStep(null); question.current?.focus(); }} onCancel={() => cancel(card.kind)} />
          ) : applyOperation(card.kind, answer, bundle.project) !== null ? (
            <Button id={`${titles}-${card.kind}-apply`} size="sm" testId={`project-finishby-${card.kind}-apply`} aria-label={`Apply: ${card.title}`} aria-disabled={old || undefined} onClick={() => { if (!old) setStep(card.kind); }}>Apply…</Button>
          ) : (
            <JumpLink target={card.kind === 'people' ? 'people' : 'tasks'} testId={`project-finishby-${card.kind}-link`} onJump={onClose}>{card.kind === 'people' ? 'Change people' : 'Change tasks'}</JumpLink>
          )}
        </section>
      ))}
    </div>
  );
}

function Ask({ units, onAsk }: { units: ProjectDrawerProps['units']; onAsk: (date: string | null) => void }) {
  const id = useId();
  const context = useFieldContext(units);
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(''); // always empty at first: the date is the planner's question, never the project's deadline
  const [refused, setRefused] = useState(false);
  const read = (value: string) => parseDateField(value, { today: context.today, reference: null, fiscalYearStartMonth: context.fiscalYearStartMonth }, false);
  const parsed = read(text);
  const reading = parsed.ok ? parsed : null;
  const error = parsed.ok || (text.trim() === '' && !refused) ? null : text.trim() === '' ? 'Enter a date.' : parsed.error;
  const change = (value: string) => { setText(value); setRefused(false); onAsk(null); }; // an answer never stands beside another date
  const ask = (value: string) => {
    const next = read(value);
    setText(value);
    setRefused(!next.ok);
    onAsk(next.ok ? next.value : null);
  };
  const submit = (event: FormEvent) => { event.preventDefault(); ask(text); if (!parsed.ok) input.current?.focus(); };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => { if (reading?.fix && isFixKey(event)) { event.preventDefault(); ask(reading.fix.text); } };
  return (
    <form onSubmit={submit} noValidate className="entry-edit entry-edit-short" data-testid="project-finishby-form">
      <label htmlFor={`${id}-date`}>Finish by</label>
      <div className="entry-edit-row">
        <input
          {...NOT_A_CREDENTIAL}
          ref={input}
          id={`${id}-date`}
          type="text"
          autoComplete="off"
          value={text}
          data-testid="project-finishby-date"
          aria-invalid={error ? true : undefined}
          aria-describedby={[error ? `${id}-error` : null, reading ? `${id}-note` : null].filter(Boolean).join(' ') || undefined}
          aria-keyshortcuts={reading?.fix ? FIX_KEYS : undefined}
          onChange={(event) => change(event.target.value)}
          onKeyDown={onKeyDown}
        />
        {context.today === '' ? null : <DatePicker testId="project-finishby-date" today={context.today} value={parsed.ok ? parsed.value : null} clearable={false} onPick={ask} focusField={() => input.current?.focus()} />}
        <Button type="submit" variant="primary" size="sm" testId="project-finishby-ask" disabled={context.today === ''}>Work it out</Button>
      </div>
      {reading ? (
        <p id={`${id}-note`} className="entry-line" data-testid="project-finishby-date-note">
          <span className="muted">{reading.note}</span>
          {reading.warn ? <> <Chip variant="warn">{reading.warn}</Chip></> : null}
          {reading.fix ? <> <Button size="sm" variant="ghost" tabIndex={-1} testId="project-finishby-date-fix" onMouseDown={(event) => event.preventDefault()} onClick={() => { ask(reading.fix?.text ?? ''); input.current?.focus(); }}>{reading.fix.label}</Button> <span className="muted">{FIX_KEYS_SHOWN}</span></> : null}
        </p>
      ) : null}
      <span role="status" className="sr-only">{warningSpoken(reading)}</span>
      {error ? <p id={`${id}-error`} role="alert" className="field-error" data-testid="project-finishby-date-error">{error}</p> : null}
    </form>
  );
}

export function FinishByDrawer({ projectKey, bundle, units, onClose }: ProjectDrawerProps) {
  const session = useSession();
  const [date, setDate] = useState<string | null>(null);
  const { query: answer, limited } = useFinishBy(projectKey, date);
  // what the server says about this kind of project (an event, a closed one, one with no schedule) is an answer, not a failure to try again
  const refusal = answer.error instanceof ApiError && answer.error.status === 422 ? serverText(answer.error.errors?.[0]?.message ?? answer.error.detail) : null;
  return (
    <Drawer open title="Finish by a date" onClose={closeToOpener(FINISH_BY_OPENER_ID, onClose)} testId="drawer-finishby">
      <Ask units={units} onAsk={setDate} />
      {date === null ? <p className="muted">Enter any date to see what it would take: more people, less scope or an earlier start. Asking changes nothing.</p>
        : refusal !== null ? <p role="alert" data-testid="project-finishby-refused">{refusal}</p>
          : answer.data !== undefined ? (
            <>
              {limited ? <p role="status" data-testid="project-finishby-limited">{LIMITED_TEXT} Nothing can be applied until it is answered.</p> : null}
              <Answers key={date} answer={answer.data} old={answer.isFetching || failedBehind(answer)} bundle={bundle} units={units} canWrite={canWriteWaits(session.data)} onClose={onClose} />
            </>
          )
            : answer.isError ? <ErrorState area="finishby" error={answer.error} onRetry={() => void answer.refetch()} />
              : limited ? <p role="status" data-testid="project-finishby-limited">{LIMITED_TEXT}</p>
              : <LoadingState area="finishby" rows={3} label="Working it out" />}
    </Drawer>
  );
}
