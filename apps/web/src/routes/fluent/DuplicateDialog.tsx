// R3-FLUENT (OWN-D138, UI-707): Duplicate a project. A new title and key are confirmed; the rest is copied as one change set, so one Undo takes the copy away.
// The server's dry run says before the save whether the title and key are free and what the copy adds. After it the copy's page opens.
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, Dialog, LoadingState } from '../../components/index.ts';
import { CutLine, EntryForm, listLoad, secretErrors, useEntryWrite } from '../../components/entry/index.ts';
import type { FormField } from '../../components/entry/index.ts';
import { LIMITED_TEXT, usePreviewAnswer } from '../../components/entry/usePreview.ts';
import { useGoalOptions } from '../../api/queries.ts';
import { outcomeUnknown } from '../../components/entry/failure.ts';
import { settleNew } from '../projects/newProjectForm.ts';
import type { NewValues } from '../projects/newProjectForm.ts';
import { freeKey } from '../split/split.ts';
import { applyOperations } from './changes.ts';
import { copyCut, copyFailure, copyLines, copyOperations, copyRefusal, copyResult, copyValues, tooMany, validateCopy } from './duplicate.ts';
import type { CopyField, CopySource, CopyValues } from './duplicate.ts';
import { NO_KEYS, useTakenKeys } from './reads.ts';
import './fluent.css';

/** OWN-D170: as Split, the form opens once the keys that are taken are read, so the key it proposes is free. */
export function DuplicateDialog({ source, onClose }: { source: CopySource; onClose: () => void }) {
  const keys = useTakenKeys();
  // two dialogs, not one that changes: the form opens anew, so the keyboard starts on its first field
  // `isFetched`, not `isPending`: a read that failed is pending again whenever the page is read again, and the open form would go with what was typed
  return !keys.isFetched ? (
    <Dialog key="loading" open title="Duplicate project" testId="dialog-duplicate" onClose={onClose}>
      <LoadingState area="project-copy" rows={2} label="Loading the keys in use" />
      <div className="dialog-actions"><Button testId="project-copy-close" onClick={onClose}>Close</Button></div>
    </Dialog>
  ) : <DuplicateForm key="form" source={source} taken={keys.data ?? NO_KEYS} onClose={onClose} />;
}

function DuplicateForm({ source: live, taken, onClose }: { source: CopySource; taken: ReadonlySet<string>; onClose: () => void }) {
  const navigate = useNavigate();
  const goals = useGoalOptions();
  const [source] = useState(live); // the project as it was when the dialog opened
  const [initial] = useState(() => copyValues(source.project.title, taken));
  const [values, setValues] = useState(initial);
  const [made] = useState<{ key: string | null }>({ key: null });
  const archived = useMemo(() => new Set((goals.data ?? []).filter((goal) => goal.archived).map((goal) => goal.id)), [goals.data]);
  // OWN-D170: the operations of the last save, until the server has refused them. A dry run of them answered after it finds the title and key of the copy itself taken:
  // that is no refusal, neither while the page is read again nor when the answer was lost and the same is to be sent once more (OWN-D166)
  const [sent, setSent] = useState<string | null>(null);
  const write = useEntryWrite<CopyField>((error) => { if (!outcomeUnknown(error)) setSent(null); return copyFailure(error); }, () => { onClose(); if (made.key !== null) void navigate(`/projects/${made.key}`); });
  const operations = copyOperations(source, values, archived);
  const over = tooMany(operations);
  // OWN-D126, OWN-D170: the form marks text shaped like a secret and holds Save; nothing is asked of the server with it either
  const wrong = Object.keys(validateCopy(values)).length > 0 || Object.keys(secretErrors(['title', 'key'], {}, values)).length > 0;
  const cut = copyCut(source, archived);
  const ready = goals.data !== undefined && over === null && !wrong;
  const answer = usePreviewAnswer(ready ? operations : null);
  const refusal = answer.state === 'ready' && !write.pending && sent !== JSON.stringify(operations) ? copyRefusal(answer.data) : null;
  const fields: readonly FormField<CopyValues>[] = [
    { name: 'title', label: 'Title', list: listLoad(goals, 'goals') }, // the goals say which of them the copy cannot take
    { name: 'key', label: 'Key', hint: 'The short name in the address of its page. It follows the title until you type one.' },
  ];
  return (
    <Dialog open title="Duplicate project" testId="dialog-duplicate" onClose={write.close}>
      <EntryForm<CopyValues>
        testId="project-copyform"
        fields={fields}
        initial={initial}
        settle={(next, changed) => { const { title, key, keyTyped } = settleNew(next as unknown as NewValues, changed); return { title, key: keyTyped === '' && changed !== 'key' ? freeKey(key, taken) : key, keyTyped }; }}
        onValues={setValues}
        validate={validateCopy}
        saveLabel="Create the copy"
        blockSave={over !== null || refusal !== null}
        pending={write.pending}
        failure={write.failure ?? refusal}
        onCancel={write.close}
        onSubmit={(next) => {
          const copy = copyOperations(source, next, archived);
          setSent(JSON.stringify(copy));
          void write.run('save', async () => { const written = await applyOperations(copy); made.key = next.key.trim(); return written; }, `Project "${next.title.trim()}" created as a copy of "${source.project.title}".`, 'toast-project-copy');
        }}
      >
        <div className="fluent-result" data-testid="project-copyform-about">{copyLines(source, archived).map((line) => <p key={line}>{line}</p>)}<CutLine text={cut} testId="project-copyform-cut" /></div>
        {over ? <p role="alert" className="field-error" data-testid="project-copyform-toomany">{over}</p> : null}
        <div role="status" className="fluent-result" data-testid="project-copyform-result">{answer.state === 'ready' && answer.data.valid ? copyResult(answer.data, source).map((line) => <p key={line}>{line}</p>) : answer.state === 'failed' && answer.limited ? <p>{LIMITED_TEXT}</p> : null}</div>
      </EntryForm>
    </Dialog>
  );
}
