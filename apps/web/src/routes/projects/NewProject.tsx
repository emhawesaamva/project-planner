// OWN-D112 (UI-926 Entry, S03-1, S03-2): the New project button and its dialog. The server's dry run of the same create is asked while the form is filled:
// a key or a name that is taken is said under its field and Save stays off; an accepted one says what is added. After the save the new project's page opens.
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { Button, Dialog, labelOf } from '../../components/index.ts';
import { EntryForm, UnsavedGuard, listLoad, secretErrors, useEntryWrite, useOpenerFocus } from '../../components/entry/index.ts';
import type { FormField } from '../../components/entry/index.ts';
import { LIMITED_TEXT, usePreviewAnswer } from '../../components/entry/usePreview.ts';
import { useGoalOptions, useGroupOptions, useSession, useSettings, useToday } from '../../api/queries.ts';
import { NO_KEYS, useTakenKeys } from '../fluent/reads.ts';
import { freeKey } from '../split/split.ts';
import { canWriteWaits } from '../project/waitForm.ts';
import { NEW_VALUES, newBody, newFailure, newLines, newPreview, previewRefusal, readNewDate, settleNew, validateNew } from './newProjectForm.ts';
import type { NewField, NewValues } from './newProjectForm.ts';
import { createProject } from './writes.ts';
import type { OpenLink } from '../../api/writes.ts';

/**
 * `quick` (R3-NAV, OWN-D147): the form opened from the header's Add. It does not open the new project: the toast links to it; `extra` is drawn
 * under the fields ("Add another") and `added` is told the key and answers with the link.
 */
export function NewProjectForm({ onClose, quick }: { onClose: () => void; quick?: { extra?: ReactNode; added: (key: string) => OpenLink } }) {
  const navigate = useNavigate();
  const today = useToday();
  const settings = useSettings();
  const goals = useGoalOptions();
  const groups = useGroupOptions();
  const created = useRef<string | null>(null);
  const [values, setValues] = useState<NewValues>(NEW_VALUES);
  const write = useEntryWrite<NewField>(newFailure, () => {
    onClose();
    if (created.current !== null && !quick) void navigate(`/projects/${created.current}`);
  });
  // OWN-D174: the key proposed is one that no project has, in Trash or out of it. The form does not wait for the read of the keys: what is typed meanwhile is kept, and the key is
  // proposed as it is until they come. When they cannot be read, or the save is sooner, the server's refusal says it at the field.
  const taken = useTakenKeys().data ?? NO_KEYS;
  const line = useRef<HTMLParagraphElement>(null);
  const proposing = useRef(false);
  const settle = (next: NewValues, changed: string): NewValues => {
    if (proposing.current) return next; // the proposal below: not a key that was typed
    const now = settleNew(next, changed);
    return now.keyTyped === '' && changed !== 'key' ? { ...now, key: freeKey(now.key, taken) } : now;
  };
  // the keys came after the title: the free key goes in as an input event of its field, since the form holds its own values; the focus and the other fields stay.
  // Not once a save was sent: its refusal is about the key on screen, and after a lost answer the same must be sent again (OWN-D171)
  const free = values.keyTyped === '' && !write.pending && write.failure === null && created.current === null ? freeKey(values.key, taken) : values.key;
  useEffect(() => {
    const field = line.current?.closest('form')?.querySelector<HTMLInputElement>('[data-testid="project-newform-key"]');
    if (!field || free === values.key || field.value !== values.key) return;
    proposing.current = true;
    try {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, free); // past React's own setter, which would take the event for no change
      field.dispatchEvent(new Event('input', { bubbles: true }));
    } finally { proposing.current = false; }
  }, [free, values.key]);
  const dates = { today: today.data ?? '', fiscalYearStartMonth: settings.data?.fiscalYearStartMonth ?? 1 };
  const operations = newPreview(values, dates);
  // OWN-D126, OWN-D170: the form marks text shaped like a secret and holds Save; nothing is asked of the server with it either
  const answer = usePreviewAnswer(Object.keys(secretErrors(['title', 'key'], {}, values)).length > 0 ? null : operations);
  // OWN-D170: not while the save is under way: a dry run answered after it finds the title and key of this very project taken, and a form with a refusal is an unsaved edit
  const refusal = answer.state === 'ready' && !write.pending ? previewRefusal(answer.data) : null;
  const event = values.type === 'event';
  const fields: readonly FormField<NewValues>[] = [
    { name: 'title', label: 'Title' },
    { name: 'key', label: 'Key', hint: 'The short name in the address of its page. It follows the title until you type one.' },
    { name: 'type', label: 'Type', kind: 'select', options: ['work', 'event'].map((value) => ({ value, label: labelOf('project.type', value) })) },
    { name: 'startDate', label: 'Start date', kind: 'date', optional: !event },
    { name: 'finishDate', label: 'End date', kind: 'date', hidden: (now) => now.type !== 'event' },
    { name: 'groupId', label: 'Group', kind: 'select', optional: true, list: listLoad(groups, 'groups'), options: [{ value: '', label: 'No group' }, ...(groups.data ?? []).filter((group) => !group.archived).map((group) => ({ value: group.id, label: group.name }))] },
    { name: 'goalIds', label: 'Goals', kind: 'checks', optional: true, list: listLoad(goals, 'goals'), options: [...(goals.data ?? [])].filter((goal) => !goal.archived).sort((a, b) => a.sortOrder - b.sortOrder).map((goal) => ({ value: goal.id, label: goal.name })) },
    { name: 'summary', label: 'Summary', optional: true },
  ];
  return (
    <Dialog open title="New project" testId="dialog-project-new" onClose={write.close}>
      <EntryForm<NewValues>
        testId="project-newform"
        today={dates.today}
        fields={fields}
        initial={NEW_VALUES}
        settle={settle}
        onValues={setValues}
        validate={(now) => validateNew(now, dates)}
        read={(field, now) => (field === 'startDate' || field === 'finishDate' ? readNewDate(field, now, dates) : null)}
        saveLabel="Create project"
        blockSave={refusal !== null}
        pending={write.pending}
        failure={write.failure ?? refusal}
        onCancel={write.close}
        onSubmit={(now) => {
          const body = newBody(now, dates);
          void write.run('save', async () => {
            const made = await createProject(body);
            created.current = made.key;
            return quick ? { ...made, open: quick.added(made.key) } : made;
          }, `Project "${body.title}" created.`, 'toast-project-new');
        }}
      >
        <p ref={line} role="status" className="muted entry-line entry-preview" data-testid="project-newform-line">
          {answer.state === 'ready' && answer.data.valid ? newLines(answer.data, newBody(values, dates)).join(' ') : answer.state === 'failed' && answer.limited ? LIMITED_TEXT : ''}
        </p>
        {quick?.extra}
      </EntryForm>
    </Dialog>
  );
}

/** Nothing for a reader who may not write. `guard`: the page has no `UnsavedGuard` of its own (a page holds one). */
export function NewProjectButton({ testId = 'projects-button-new', guard = false }: { testId?: string; guard?: boolean }) {
  const session = useSession();
  const [open, setOpen] = useState(false);
  const none = useRef<HTMLElement>(null);
  const openedBy = useOpenerFocus(open, none);
  if (!canWriteWaits(session.data)) return null;
  return (
    <>
      <Button variant="primary" testId={testId} onClick={(event) => { openedBy(event.currentTarget); setOpen(true); }}>New project</Button>
      {open ? <NewProjectForm onClose={() => setOpen(false)} /> : null}
      {guard ? <UnsavedGuard /> : null}
    </>
  );
}
