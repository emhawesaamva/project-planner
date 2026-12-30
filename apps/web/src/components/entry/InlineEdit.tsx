// R2-PAGE step 1 (UI-030, UI-031, UI-170, UI-171): one value edited in place. View: the value is a button (click, Enter or Space opens it).
// Edit: Enter or Save saves, Esc or Cancel restores, and focus goes back to the value. While the save is in flight the new value is shown
// (optimistic); a refusal rolls it back, reopens the field with what was typed and writes the error under it; a version conflict says so, shows
// the current value and offers Reload, or Keep mine and Take theirs (`keepMine`). One unchanged field is in edit at a time per `EditGroup`. Only what the planner changed is sent (the caller's
// `save` builds the request); every accepted write re-reads the page (`refreshAfterWrite`).
// P1 (OWN-D68): a 429 reopens the field with what was typed, counts down and sends the save again; typing stops the wait, Cancel drops it. A field
// the server refused stays open when another one is opened, and the saves of one group go one after the other, each with the version the last one left.
// OWN-D71: Cancel and Esc with changed text ask first (`UnsavedGuard`), and a changed field stays open when another one is opened: only its own Save, Cancel or Esc ends it.
// P5 (OWN-D76): a field may carry one choice about its save (`choice`: a checkbox between the field and Save, on each time the field opens) and a notice
// under it that says what the save would do. Both are there for as long as the field is in edit; only the notice's text changes with what is typed.
// OWN-D137: a value a button cannot hold (formatted text, a link, the heading) opens when its text is clicked (`affordance="text"`, `EditableText`).
import { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { RetryStopped, createTurns, retryRateLimited } from '../../api/rate-limit.ts';
import { refreshAfterWrite } from '../../api/writes.ts';
import type { Saved } from '../../api/writes.ts';
import { Button } from '../Button.tsx';
import { Chip } from '../Chip.tsx';
import { useUndo } from '../undo/UndoProvider.tsx';
import { changedText } from '../undo/undoText.ts';
import { NOT_A_CREDENTIAL } from '../notACredential.ts';
import { CutLine } from './CutLine.tsx';
import { holdsOf, typedCut } from './cutLine.ts';
import type { TextHolds } from './cutLine.ts';
import { DatePicker } from './DatePicker.tsx';
import { EditableText } from './EditableText.tsx';
import { TextButton } from './TextButton.tsx';
import { useDirtyEdit } from './dirty.ts';
import { VIEW, editReducer, keyAction } from './editState.ts';
import { CONFLICT_MESSAGE, failureLine, staleAfterRefusal } from './failure.ts';
import type { EntryFailure } from './failure.ts';
import { FIX_KEYS, FIX_KEYS_SHOWN, isFixKey, warningSpoken } from './fieldParse.ts';
import type { FieldParse } from './fieldParse.ts';
import { MarkdownEditor } from './MarkdownEditor.tsx';
import { previewText, waitingText } from './preview.ts';
import { secretError } from './secretText.ts';
import type { PreviewData, PreviewOp } from './preview.ts';
import { LIMITED_TEXT, usePreviewAnswer } from './usePreview.ts';
import type { PreviewAnswer } from './usePreview.ts';
import { WaitingLine } from './WaitingLine.tsx';
import './entry.css';

/** A typed or stored text in words: the labels of the choices of a select or a list of boxes, else the text. */
function inWords(text: string, editor: string, options: readonly EditOption[]): string {
  const label = (value: string): string => options.find((option) => option.value === value)?.label ?? value;
  return editor === 'select' ? label(text) : editor === 'checks' && text !== '' ? text.split(',').map(label).join(', ') : text;
}

interface Group { active: string | null; setActive: (name: string | null) => void; turns: ReturnType<typeof createTurns> }
const GroupContext = createContext<Group | null>(null);
const TurnsContext = createContext<Group['turns'] | null>(null);

/** P1 (OWN-D68): the saves of every field in place inside go one after the other, also across groups: the header and the Plan brief write one record. */
export function SaveTurns({ children }: { children: ReactNode }) {
  const [turns] = useState(createTurns);
  return <TurnsContext.Provider value={turns}>{children}</TurnsContext.Provider>;
}

/** The fields inside share one edit: opening one closes the other, unless its text was changed (OWN-D71) or the server refused its save. */
export function EditGroup({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<string | null>(null);
  const [own] = useState(createTurns);
  const turns = useContext(TurnsContext) ?? own;
  const value = useMemo(() => ({ active, setActive, turns }), [active, turns]);
  return <GroupContext.Provider value={value}>{children}</GroupContext.Provider>;
}

export interface EditOption { value: string; label: string }

export interface InlineEditProps<T> {
  /** The field's key inside its group. */
  name: string;
  label: string;
  /** `project-edit-start`: the value button; the input is `<testId>-input`, Save `<testId>-save`, the error `<testId>-error`. */
  testId: string;
  /** What the page shows for the value. */
  display: ReactNode;
  /**
   * `value`: the display itself is the button. `text` (OWN-D137): a click on the display opens the editor, except on a link in it (for content a button cannot
   * hold); the click target is `<testId>-display`. `button`: the display is followed by a small Edit button (the display is itself a link: the Projects table's title).
   */
  affordance?: 'value' | 'text' | 'button';
  /** With `text`: the display stays on the page while the editor is open and the save is in flight (the page's heading, OWN-D137). */
  keepDisplay?: boolean;
  /** UC-44, OWN-D112: the value sits in a table cell: its text can be selected by dragging, and a click anywhere in the cell opens the editor (`DataTable`). */
  inCell?: boolean;
  /** The text the editor opens with. */
  initial: string;
  editor?: 'text' | 'textarea' | 'markdown' | 'select' | 'checks';
  /** What the text may hold, when its editor does not say it: a name, or one line in a large editor. */
  holds?: TextHolds;
  options?: readonly EditOption[];
  hint?: string;
  placeholder?: string;
  width?: 'short' | 'normal' | 'wide';
  parse: (text: string) => FieldParse<T>;
  /** True when the parsed value is what is stored: nothing is sent. */
  same: (value: T) => boolean;
  /** Sends the write; resolves with the warnings and the change set it came back with (R3-UNDO: the toast and its Undo); throws the `ApiError`. `chosen` is the box of `choice` (true when there is none). */
  save: (value: T, chosen: boolean) => Promise<Saved>;
  failure: (error: unknown) => EntryFailure;
  /** The current value in words, from the document a version conflict carries. */
  currentText?: (current: Record<string, unknown>) => string | null;
  /** What the field shows while the save is in flight; the typed text when not given. */
  pendingText?: (value: T) => ReactNode;
  /** R3-UNDO: what the toast calls the value, when the label alone does not say it ("Size S"). It then gives the new value in the words of `pendingText`. */
  saidAs?: string;
  preview?: { projectId: string; operations: (value: T, chosen: boolean) => PreviewOp[] | null; /** Said before the End dates (OWN-D111). */ say?: (data: PreviewData) => string[] };
  /** OWN-D141: told the server's answer about what is typed, for figures elsewhere on the page; null when there is none any more. Kept while the save is in flight. Keep it stable. */
  onPreview?: (data: PreviewData | null) => void;
  /** OWN-D111: a version conflict shows both values and offers Keep mine and Take theirs in place of Reload, also when the page was read again while the field was open. */
  keepMine?: boolean;
  /** P5 (OWN-D76). The caller decides from what is stored whether it is given, never from what is typed. */
  choice?: { name: string; label: string; notice: (answer: PreviewAnswer, value: T, chosen: boolean) => string };
  /** A date field (OWN-D67): the "Choose a date" button sits beside the input while the field is in edit. `today` is the server's today. */
  calendar?: { today: string };
}

export function InlineEdit<T>(props: InlineEditProps<T>) {
  const { name, label, testId, display, affordance = 'value', keepDisplay = false, inCell = false, initial, editor = 'text', holds = holdsOf('', editor), options = [], hint, placeholder, width = 'normal', parse, same, save, failure, currentText, pendingText, saidAs = label, preview, onPreview, keepMine = false, choice, calendar } = props;
  const [state, dispatch] = useReducer(editReducer, VIEW);
  const tid = (suffix: string): string => `${testId}-${suffix}`; // the caller's `testId` follows the pattern (UI-062)
  const group = useContext(GroupContext);
  const queryClient = useQueryClient();
  const undo = useUndo();
  const id = useId();
  const opener = useRef<HTMLElement | null>(null);
  const input = useRef<HTMLElement | null>(null);
  const [pending, setPending] = useState<ReactNode>(null);
  const [ticked, setTicked] = useState(true); // the box of `choice`
  const chosen = choice === undefined || ticked;
  const [current, setCurrent] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);
  const opened = useRef(initial);
  const sameAsOpened = useRef(same); // whether a value is the one stored when the field opened
  const [waiting, setWaiting] = useState<number | null>(null);
  const [queued, setQueued] = useState(false); // submitted, and another save of the group is still under way
  const attempt = useRef<AbortController | null>(null);
  const refused = useRef(false);
  const [ownTurns] = useState(createTurns);
  const pageTurns = useContext(TurnsContext);
  const latestSave = useRef(save);
  useLayoutEffect(() => { latestSave.current = save; });

  // one field in edit at a time per group: another field opening closes this one, but never drops changed text (OWN-D71). Asked only at that
  // moment: a changed field that stayed open does not close under the planner's hands when its text is typed back.
  const activeElsewhere = group !== null && group.active !== null && group.active !== name;
  const changed = useRef(false);
  useEffect(() => { if (activeElsewhere && state.mode === 'edit' && !refused.current && !changed.current) dispatch({ type: 'cancel' }); }, [activeElsewhere, state.mode]);

  // focus: into the editor when it opens, back to the value when it closes
  const lastMode = useRef(state.mode);
  useEffect(() => {
    const before = lastMode.current;
    lastMode.current = state.mode;
    // a save that ends while the planner is typing somewhere else does not take the keyboard
    const idle = document.activeElement === null || document.activeElement === document.body;
    if (state.mode === 'edit' && (before === 'view' || (before === 'saving' && idle))) input.current?.focus();
    if ((state.mode === 'view' || state.mode === 'conflict') && before !== 'view' && before !== 'conflict' && idle) opener.current?.focus();
    if (state.mode === 'view' && before === 'conflict') opener.current?.focus(); // Reload is gone: back to the value
    if (state.mode === 'view' && before !== 'view' && group?.active === name) group.setActive(null);
  }, [state.mode, activeElsewhere, group, name]);

  const draft = state.mode === 'view' ? '' : state.draft;
  const parsed = state.mode === 'edit' ? parse(draft) : null;
  const touched = state.mode === 'edit' && draft !== opened.current;
  const edited = touched && !(calendar !== undefined && parsed?.ok === true && same(parsed.value)); // OWN-D92: a date is compared as the day it reads as, not as text
  useLayoutEffect(() => { changed.current = edited; });
  // OWN-D126 (UI-908): text shaped like a secret is marked as it is typed, Save is off, and no preview is asked with it. Said before any other error: one may quote the text
  const secret = useMemo(() => (touched && editor !== 'select' && editor !== 'checks' ? secretError(draft) : null), [touched, editor, draft]);
  const liveError = state.mode === 'edit' ? secret ?? state.error ?? (touched && parsed && !parsed.ok ? parsed.error : null) : null;
  const operations = preview && secret === null && parsed?.ok && !same(parsed.value) ? preview.operations(parsed.value, chosen) : null;
  const answer = usePreviewAnswer(operations);
  const previewLine = answer.state === 'ready' ? previewText(answer.data, preview?.projectId ?? '', answer.data.valid ? preview?.say?.(answer.data) : []) : answer.state === 'failed' && answer.limited ? LIMITED_TEXT : '';
  const previewed = answer.state === 'ready' && answer.data.valid ? answer.data : null;
  const dependents = waitingText(previewed?.impact?.waitingChanges); // OWN-D150 (b): who waits on what this moves
  const told = useRef(false);
  useEffect(() => {
    if (!onPreview || state.mode === 'saving' || (previewed === null && !told.current)) return;
    told.current = previewed !== null;
    onPreview(previewed);
  }, [onPreview, previewed, state.mode]);
  useEffect(() => () => { if (told.current) onPreview?.(null); }, [onPreview]);
  const notice = choice && parsed?.ok && operations ? choice.notice(answer, parsed.value, chosen) : '';
  // OWN-D67: text that differs from what the field opened with is an edit that is not saved (the page asks before it is left)
  const cancel = () => { attempt.current?.abort('close'); setWaiting(null); dispatch({ type: 'cancel' }); };
  const askCancel = useDirtyEdit(edited, { focus: () => input.current?.focus(), discard: cancel, hold: () => { if (waiting !== null) attempt.current?.abort('edit'); } });
  useDirtyEdit(queued, { discard: cancel });
  useDirtyEdit(keepMine && state.mode === 'conflict', { discard: () => dispatch({ type: 'reload' }) }); // OWN-D111: what was typed is still there

  const open = () => {
    opened.current = initial;
    sameAsOpened.current = same;
    refused.current = false;
    setTicked(true);
    setCurrent(null);
    group?.setActive(name);
    dispatch({ type: 'open', text: initial });
  };

  async function submit() {
    if (state.mode !== 'edit' || secret !== null) return;
    const result = parse(state.draft);
    if (!result.ok) { dispatch({ type: 'invalid', error: result.error }); return; }
    if (state.draft === opened.current || same(result.value)) { cancel(); return; } // nothing changed: nothing is sent
    setPending(pendingText ? pendingText(result.value) : state.draft);
    attempt.current?.abort('close'); // Save pressed during a wait: this one takes its place
    const controller = new AbortController();
    attempt.current = controller;
    setWaiting(null);
    dispatch({ type: 'submit' });
    const stored = parse(initial); // compared as a value: days shown as hours meanwhile are the same Scope
    if (keepMine && initial !== opened.current && !(stored.ok && sameAsOpened.current(stored.value))) { // OWN-D111: the page was read again meanwhile and holds another value: it is not overwritten unseen
      setCurrent(inWords(initial, editor, options));
      dispatch({ type: 'conflict', message: `${CONFLICT_MESSAGE}.` });
      return;
    }
    setQueued(true);
    await (group?.turns ?? pageTurns ?? ownTurns)(() => send(result.value, chosen, controller));
  }

  /** OWN-D111: the page is read again, then what was typed is sent with the version it holds now. */
  async function keep() {
    if (state.mode !== 'conflict') return;
    const result = parse(state.draft);
    setReloading(true);
    try { await refreshAfterWrite(queryClient); } catch { /* the page shows its own error */ }
    setReloading(false);
    if (!result.ok) { dispatch({ type: 'keep' }); dispatch({ type: 'failed', error: result.error }); return; } // open again with what was typed
    await new Promise((resolve) => setTimeout(resolve, 0)); // the page has drawn the version just read
    const controller = new AbortController();
    attempt.current = controller;
    dispatch({ type: 'keep' });
    setQueued(true);
    await (group?.turns ?? pageTurns ?? ownTurns)(() => send(result.value, chosen, controller));
  }

  async function send(value: T, withChoice: boolean, controller: AbortController): Promise<void> {
    setQueued(false);
    if (controller.signal.aborted) return;
    let written: Saved;
    try {
      written = await undo.during(() => retryRateLimited(() => latestSave.current(value, withChoice), { // each try carries the version the page holds then, as pressing Save would
        signal: controller.signal,
        onWait: (seconds) => { refused.current = true; setWaiting(seconds); dispatch(seconds === null ? { type: 'submit' } : { type: 'failed', error: '' }); },
      }));
    } catch (thrown) {
      if (thrown instanceof RetryStopped) {
        if (controller.signal.reason === 'close') return;
        setWaiting(null);
        dispatch({ type: 'invalid', error: failureLine(failure(thrown.refusal)) });
        return;
      }
      const error = thrown;
      refused.current = true;
      const refusal = failure(error);
      if (refusal.conflict) {
        setCurrent(refusal.current && currentText ? currentText(refusal.current) : null);
        dispatch({ type: 'conflict', message: refusal.message });
      } else {
        if (staleAfterRefusal(error)) { try { await refreshAfterWrite(queryClient); } catch { /* the page shows its own error */ } }
        dispatch({ type: 'failed', error: failureLine(refusal) });
      }
      return;
    }
    const text = pendingText?.(value);
    undo.saved(written, changedText(saidAs, typeof text === 'string' ? text : null));
    try { await refreshAfterWrite(queryClient); } catch { /* the write succeeded; a failed re-read shows its own error state */ }
    dispatch({ type: 'saved' });
    await new Promise((resolve) => setTimeout(resolve, 0)); // the page has drawn what was read before the next save of the group is built
  }

  async function reload() {
    setReloading(true);
    try { await refreshAfterWrite(queryClient); } catch { /* the page shows its own error */ }
    setReloading(false);
    dispatch({ type: 'reload' });
  }

  // P1 (OWN-D68): every change of the text ends a wait: the refused save held the older text
  const type = (text: string) => { if (waiting !== null) attempt.current?.abort('edit'); dispatch({ type: 'type', text }); };

  // P3 (OWN-D70): as in `EntryForm`: Alt+ArrowDown in the field takes the fix, whose button is not a Tab stop
  const fix = parsed?.ok ? parsed.fix : undefined;
  const applyFix = () => { if (fix) { type(fix.text); input.current?.focus(); } };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (fix && isFixKey(event)) { event.preventDefault(); applyFix(); return; }
    const action = keyAction({ key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing }, editor === 'textarea' || editor === 'markdown');
    if (action === null) return;
    event.preventDefault();
    event.stopPropagation();
    if (action === 'save') void submit(); else askCancel();
  };

  const text = (onOpen: (() => void) | null) => <EditableText key="text" label={label} testId={testId} onOpen={onOpen} openerRef={(el) => { opener.current = el; }}>{display}</EditableText>;
  const kept = affordance === 'text' && keepDisplay ? text(null) : null; // the same element in every mode: the heading is never taken off the page

  if (state.mode === 'edit') {
    const describedBy = [liveError ? `${id}-error` : null, hint ? `${id}-hint` : null, parsed?.ok && (parsed.note || parsed.warn) ? `${id}-note` : null].filter(Boolean).join(' ') || undefined;
    const common = { ...NOT_A_CREDENTIAL, id, 'aria-label': label, 'aria-invalid': liveError ? true : undefined, 'aria-describedby': describedBy, 'aria-keyshortcuts': fix ? FIX_KEYS : undefined, 'data-testid': `${testId}-input` } as const;
    const set = type;
    const checks = draft === '' ? [] : draft.split(',');
    return (
      <>
      {kept}
      <div className={`entry-edit entry-edit-${width}`} data-testid={tid(`editor`)}>
        <div className="entry-edit-row">
          {editor === 'text' ? <input {...common} ref={(el) => { input.current = el; }} type="text" placeholder={placeholder} value={draft} onChange={(event) => set(event.target.value)} onKeyDown={onKeyDown} /> : null}
          {editor === 'text' && calendar && calendar.today !== '' ? (
            <DatePicker testId={testId} today={calendar.today} value={parsed?.ok ? parsed.value : null} clearable={parse('').ok} onPick={set} focusField={() => input.current?.focus()} />
          ) : null}
          {editor === 'textarea' ? <textarea {...common} ref={(el) => { input.current = el; }} rows={3} value={draft} onChange={(event) => set(event.target.value)} onKeyDown={onKeyDown} /> : null}
          {editor === 'markdown' ? <MarkdownEditor id={id} label={label} testId={`${testId}-input`} value={draft} invalid={Boolean(liveError)} describedBy={describedBy} onChange={set} onKeyDown={onKeyDown} inputRef={(el) => { input.current = el; }} /> : null}
          {editor === 'select' ? (
            <select {...common} ref={(el) => { input.current = el; }} value={draft} onChange={(event) => set(event.target.value)} onKeyDown={onKeyDown}>
              {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          ) : null}
          {editor === 'checks' ? (
            <fieldset className="entry-checks" aria-describedby={describedBy} data-testid={tid(`input`)} onKeyDown={onKeyDown}>
              <legend className="sr-only">{label}</legend>
              {options.length === 0 ? <span className="muted">Nothing to choose from yet</span> : null}
              {options.map((option, index) => (
                <label key={option.value} className="project-check">
                  <input
                    ref={index === 0 ? (el) => { input.current = el; } : undefined}
                    type="checkbox"
                    checked={checks.includes(option.value)}
                    onChange={(event) => set((event.target.checked ? [...checks, option.value] : checks.filter((value) => value !== option.value)).join(','))}
                  />
                  <span>{option.label}</span>
                </label>
              ))}
            </fieldset>
          ) : null}
          {choice ? (
            <label className="entry-choice">
              <input type="checkbox" checked={ticked} aria-describedby={`${id}-choice`} data-testid={tid(choice.name)} onKeyDown={onKeyDown} onChange={(event) => { if (waiting !== null) attempt.current?.abort('edit'); setTicked(event.target.checked); }} />
              <span>{choice.label}</span>
            </label>
          ) : null}
          <span className="entry-actions">
            <Button size="sm" variant="primary" disabled={secret !== null} testId={`${testId}-save`} onClick={() => void submit()}>Save</Button>
            <Button size="sm" testId={`${testId}-cancel`} onClick={askCancel}>Cancel</Button>
          </span>
        </div>
        {hint ? <p id={`${id}-hint`} className="muted entry-line">{hint}</p> : null}
        {parsed?.ok && (parsed.note || parsed.warn) ? (
          <p id={`${id}-note`} className="entry-line" data-testid={tid(`note`)}>
            {parsed.note ? <span className="muted">{parsed.note}</span> : null}
            {parsed.warn ? <> <Chip variant="warn" testId={`${testId}-weekend`}>{parsed.warn}</Chip></> : null}
            {parsed.fix ? <> <Button size="sm" variant="ghost" tabIndex={-1} testId={`${testId}-fix`} onClick={applyFix}>{parsed.fix.label}</Button> <span className="muted">{FIX_KEYS_SHOWN}</span></> : null}
          </p>
        ) : null}
        {calendar ? <span role="status" className="sr-only" data-testid={tid(`status`)}>{warningSpoken(parsed)}</span> : null}
        {liveError ? <p id={`${id}-error`} role="alert" className="field-error" data-testid={tid(`error`)}>{liveError}</p> : null}
        <CutLine text={parsed?.ok && editor !== 'select' && editor !== 'checks' ? typedCut([{ label, text: draft, opened: opened.current, holds }]) : null} testId={tid('typedcut')} />
        {waiting !== null ? <WaitingLine seconds={waiting} testId={tid(`retrying`)} /> : null}
        {choice ? <p id={`${id}-choice`} role="status" className="entry-line entry-notice" data-testid={tid(`${choice.name}-notice`)}>{notice}</p> : null}
        {previewLine ? <p role="status" className="muted entry-line entry-preview" data-testid={tid(`preview`)}>{previewLine}</p> : null}
        {dependents ? <p role="status" className="entry-line entry-dependents" data-testid={tid(`dependents`)}>{dependents}</p> : null}
      </div>
      </>
    );
  }

  if (state.mode === 'saving') {
    return <>{kept}<span className="entry-saving" aria-busy="true" data-testid={tid(`saving`)}>{pending}<span className="sr-only"> Saving</span></span></>;
  }

  return (
    <>
      {affordance === 'text' ? text(open) : affordance === 'value' ? (
        // the value is the button: its name is what it shows (the page's text is unchanged), its description what a press does
        inCell ? <TextButton ref={(el) => { opener.current = el; }} className="entry-value" title={`Edit ${label}`} data-testid={testId} data-cell-edit="" onPress={open}>{display}</TextButton>
        : <button ref={(el) => { opener.current = el; }} type="button" className="entry-value" title={`Edit ${label}`} data-testid={testId} onClick={open}>{display}</button>
      ) : (
        <>
          {display}
          <Button ref={(el) => { opener.current = el; }} size="sm" variant="ghost" aria-label={`Edit ${label}`} testId={testId} onClick={open}>Edit</Button>
        </>
      )}
      {state.mode === 'conflict' ? (
        <span className="entry-conflict" data-testid={tid(`conflict`)}>
          <span role="alert" className="field-error" data-testid={tid(`error`)}>
            {state.message}{current !== null ? ` It is now ${current === '' ? 'empty' : current}.` : ''}
          </span>
          {' '}
          {keepMine ? <span data-testid={tid(`mine`)}>Yours: {inWords(state.draft, editor, options) || 'empty'}.</span> : null}
          {keepMine ? <Button size="sm" disabled={reloading} aria-label={`Keep mine: ${label}`} testId={`${testId}-keep`} onClick={() => void keep()}>Keep mine</Button> : null}
          <Button size="sm" disabled={reloading} testId={`${testId}-reload`} onClick={() => void reload()}>{keepMine ? 'Take theirs' : 'Reload'}</Button>
        </span>
      ) : null}
    </>
  );
}

/** A value the reader may not edit, or one that cannot be entered now: the display, and why in muted words. */
export function LockedValue({ display, reason, testId }: { display: ReactNode; reason: string; testId: string }) {
  const id = useId();
  return (
    <span className="entry-locked" data-testid={testId}>
      <button type="button" className="entry-value" disabled aria-describedby={id}>{display}</button>
      <span id={id} className="muted">{reason}</span>
    </span>
  );
}
