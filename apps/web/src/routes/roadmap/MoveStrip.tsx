// R3-DRAG (OWN-D143, UI-240, UI-249): the strip that asks before a moved bar is saved: the new start date, what the server's dry run says of it, Move and Cancel.
// Pressing the chart also pans it, so a drag alone never writes. It hangs on the bar, in the top layer (OWN-D83), and stays at the edge of the chart when the bar
// is scrolled away: a question that waits is never out of sight. It is drawn beside the chart, whose keys must not see it.
import { useEffect, useId, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { refreshAfterWrite } from '../../api/writes.ts';
import { Button } from '../../components/index.ts';
import { isShortcut } from '../../components/shortcuts.ts';
import { useFloating } from '../../components/useFloating.ts';
import { WaitingLine, failureLine, useEntryWrite } from '../../components/entry/index.ts';
import { waitingText } from '../../components/entry/preview.ts';
import { LIMITED_TEXT, usePreviewAnswer } from '../../components/entry/usePreview.ts';
import { applyOperations } from '../fluent/changes.ts';
import { useShiftItems } from '../fluent/reads.ts';
import { moveFailure, moveLines, moveOperations, moveQuestion, movedText, refusedText } from './barMove.ts';
import type { BarMove } from './barMove.ts';
import { HEADER_HEIGHT, LABEL_WIDTH } from './gantt.ts';
import type { RoadmapProject } from './gantt.ts';

export interface StripState { /** The save is under way. */ pending: boolean; /** It was refused: the bar stands where the server has it. */ refused: boolean }

interface Props {
  move: BarMove;
  /** The project as the chart holds it now; null when it is no longer on it. */
  now: RoadmapProject | null;
  scrollerRef: RefObject<HTMLDivElement | null>;
  onState: (state: StripState) => void;
  onClose: (saved: boolean) => void;
}

export function MoveStrip({ move, now, scrollerRef, onState, onClose }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const moveButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const [saved] = useState({ done: false });
  const queryClient = useQueryClient();
  const write = useEntryWrite(moveFailure, () => onClose(saved.done));
  const [behind, setBehind] = useState(false); // someone changed the project before the dry run was answered (owner 2026-12-30: without this Move would stay off for good)
  const project = behind && now ? now : write.latest(move.project, now ? [now] : []); // the one picked up; the one just read once a conflict was said
  const event = project.type === 'event';
  const items = useShiftItems(event ? [project.id] : []); // a work project's milestones are carried by the server
  const operations = event && items.data === undefined ? null : moveOperations(project, move.to, items.data ?? null);
  const [attempt, setAttempt] = useState(0);
  const answer = usePreviewAnswer(operations, attempt);
  const state = event && items.isError && items.data === undefined ? 'failed' : operations === null ? 'waiting' : answer.state;
  const limited = answer.state === 'failed' && answer.limited;
  const refused = answer.state === 'ready' && !answer.data.valid;
  const dependents = answer.state === 'ready' ? waitingText(answer.data.impact?.waitingChanges) : ''; // OWN-D150 (b)
  const overtaken = answer.state === 'failed' && answer.behind;
  const unanswered = answer.state !== 'ready'; // owner 2026-12-30: nothing is moved before the planner can read what it does, as in Shift dates
  const waiting = write.failure?.waiting;
  const failed = write.failure !== null && waiting === undefined;
  const there = project !== move.project && project.schedule.start === move.to; // someone else has moved it to the same day

  useFloating(true, panel, () => {
    const chart = scrollerRef.current?.getBoundingClientRect();
    if (!chart) return null;
    const bar = scrollerRef.current?.querySelector(`[data-testid="roadmap-bar-${move.project.key}"]`)?.getBoundingClientRect();
    const left = Math.min(Math.max(bar?.left ?? 0, chart.left + LABEL_WIDTH), chart.right);
    const within = (y: number) => Math.min(Math.max(y, chart.top + HEADER_HEIGHT), chart.bottom);
    return { left, right: left, top: within(bar?.top ?? chart.bottom), bottom: within(bar?.bottom ?? chart.bottom) };
  });

  useEffect(() => { moveButton.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => { onState({ pending: write.pending && !failed, refused: failed }); }, [write.pending, failed]);
  // a button that goes off under the keyboard would leave it nowhere
  const off = refused || there;
  const readAnew = () => { setBehind(true); void refreshAfterWrite(queryClient).catch(() => undefined); }; // the page says itself when it cannot be read
  useEffect(() => { if (overtaken) readAnew(); }, [overtaken]);
  // Safari does not put the keyboard on a button that is clicked: it goes to the nearest thing around the button that can hold it, which is the strip, the
  // main region of the page (tabindex -1) or the body. None of them is a control: the keyboard is then on no control (P14-AC-03).
  const adrift = (): boolean => { const at = document.activeElement; return at === null || at.contains(panel.current); };
  useEffect(() => { if (off && (adrift() || document.activeElement === moveButton.current)) cancelButton.current?.focus({ preventScroll: true }); }, [off]);

  // the refusal is read, and the keyboard is on the button that tries again
  useEffect(() => { if (failed && !write.pending && adrift()) (off ? cancelButton : moveButton).current?.focus({ preventScroll: true }); }, [failed, write.pending]);

  // on the document: Esc puts the bar back wherever the keyboard is, once an open menu, panel or dialog has had it
  const cancel = useRef(write.close);
  useEffect(() => { cancel.current = write.close; });
  useEffect(() => {
    const onKey = (key: KeyboardEvent) => {
      if (key.defaultPrevented || !isShortcut('move.cancel', key) || document.querySelector('dialog[open]')) return;
      key.preventDefault();
      cancel.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const save = () => {
    if (unanswered || operations === null) return;
    let effects: Parameters<typeof movedText>[3] = [];
    void write.run('save', async () => {
      const written = await applyOperations(operations);
      saved.done = true;
      effects = written.sideEffects;
      return written;
    }, () => movedText(project, move.to, operations, effects), 'toast-startdate');
  };

  const retry = () => {
    moveButton.current?.focus({ preventScroll: true }); // Try again goes away
    if (overtaken) readAnew();
    else if (operations === null) void items.refetch();
    else setAttempt((now) => now + 1);
  };

  return (
    <div
      ref={panel}
      popover="manual"
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      className="floating menu-panel gantt-move"
      data-testid="roadmap-move"
      onKeyDown={(key) => { if (key.key === 'Enter' && key.repeat) key.preventDefault(); }} // the Enter that opened the strip is still down: it saves nothing
    >
      <p id={titleId} className="gantt-move-title" data-testid="roadmap-move-title">{moveQuestion(project, move.to)}</p>
      <div role="status" className="gantt-move-effect" data-testid="roadmap-move-effect" data-state={refused ? 'refused' : limited ? 'limited' : state}>
        {behind && !failed ? <p>{there ? 'Someone has moved it to this day already. Nothing is left to move.' : 'Someone changed this since you opened it. This is for the project as it is now.'}</p> : null}
        {state === 'waiting' ? <p className="muted">Working out what this changes…</p> : null}
        {limited ? <p>{LIMITED_TEXT} Nothing can be moved until it is answered.</p> : null}
        {state === 'failed' && !limited ? <p><span className="field-error">What this changes could not be worked out. Nothing can be moved until it is.</span> <Button size="sm" testId="roadmap-move-retry" onClick={retry}>Try again</Button></p> : null}
        {answer.state === 'ready' && !refused ? <ul>{moveLines(answer.data, project.id, operations ?? []).map((line) => <li key={line}>{line}</li>)}</ul> : null}
        {answer.state === 'ready' && !refused && dependents ? <p className="entry-dependents" data-testid="roadmap-move-dependents">{dependents}</p> : null}
        {answer.state === 'ready' && refused ? <p className="field-error">{refusedText(answer.data)}</p> : null}
      </div>
      {failed && write.failure ? <p role="alert" className="field-error" data-testid="roadmap-move-error">{there ? 'Someone has moved it to this day already. Nothing is left to move.' : failureLine(write.failure)}</p> : null}
      {waiting ? <WaitingLine seconds={waiting.seconds} testId="roadmap-move-waiting" /> : null}
      <div className="gantt-move-actions">
        <Button ref={moveButton} variant="primary" testId="roadmap-move-save" disabled={off || write.pending} aria-disabled={unanswered || undefined /* not `disabled`: the keyboard waits on it for the answer */} onClick={save}>{write.pending && !failed && !waiting ? 'Moving…' : 'Move'}</Button>
        <Button ref={cancelButton} testId="roadmap-move-cancel" onClick={write.close}>Cancel</Button>
      </div>
    </div>
  );
}
