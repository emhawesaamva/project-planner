// Owner 2026-12-30: a status chosen from a task's pill menu that would move an End date. The dialog says the End date before and after; nothing is saved until
// Save, and Cancel leaves the task as it was. It opens with the answer in hand (`askTaskStatus`), and only then: a click that moves nothing saves at once.
import { useId } from 'react';
import { Dialog, labelOf } from '../../components/index.ts';
import { EntryForm, previewText, useEntryWrite } from '../../components/entry/index.ts';
import type { PreviewData } from '../../components/entry/index.ts';
import { waitingText } from '../../components/entry/preview.ts';
import { usePreviewAnswer } from '../../components/entry/usePreview.ts';
import { setTaskStatus } from './entryWrites.ts';
import type { Task } from './project.ts';
import { pendingText } from './statusInfo.ts';
import { taskFailure } from './taskForm.ts';
import { statusOperations } from './taskStatus.ts';
import type { TaskStatus } from './taskStatus.ts';

/** `asked`: the dry run of the click. */
export interface TaskStatusAsk { task: Task; to: TaskStatus; asked: PreviewData }

const NO_FIELDS = {};
export const taskStatusSaid = (task: Pick<Task, 'name'>, to: TaskStatus): string => `Task "${task.name}" is now ${labelOf('task.status', to)}.`;

/** `rows`: the tasks as the page holds them now. After a version conflict the save names the version read then (OWN-D126), and the End date is worked out again for it. */
export function TaskStatusDialog({ ask: { task, to, asked }, projectId, rows, onSaved, onClose }: { ask: TaskStatusAsk; projectId: string; rows: readonly Task[]; onSaved: (task: Task, to: TaskStatus) => void; onClose: () => void }) {
  const about = useId();
  const write = useEntryWrite(taskFailure, onClose);
  const now = write.latest(task, rows);
  const answer = usePreviewAnswer(now.version === task.version ? null : statusOperations(now, to));
  const data = answer.state === 'none' ? asked : answer.state === 'ready' ? answer.data : null;
  const there = now.status === to;
  const done = to === 'done';
  const dependents = data?.valid ? waitingText(data.impact?.waitingChanges) : '';
  return (
    <Dialog open title={done ? 'Mark task done' : 'Change task status'} testId="dialog-task-status" describedBy={about} onClose={write.close}>
      <EntryForm
        testId="project-taskstatus"
        fields={[]}
        initial={NO_FIELDS}
        validate={() => NO_FIELDS}
        saveLabel={done ? 'Mark done' : 'Save'}
        blockSave={there || data === null}
        pending={write.pending}
        failure={write.failure}
        onCancel={write.close}
        onSubmit={() => void write.run('save', async () => { const written = await setTaskStatus(now, to); onSaved(now, to); return written; }, taskStatusSaid(task, to))}
      >
        <div id={about}>
          <p className="entry-line" data-testid="project-taskstatus-change"><strong>{now.name}</strong>: {labelOf('task.status', now.status)} → {labelOf('task.status', to)}</p>
          <div role="status" data-testid="project-taskstatus-effect">
            {there ? <p className="entry-line">It is {labelOf('task.status', to)} now, so there is nothing to save here.</p>
              : <p className="entry-line">{data === null ? pendingText(answer) : previewText(data, projectId)}</p>}
            {dependents && !there ? <p className="entry-dependents" data-testid="project-taskstatus-dependents">{dependents}</p> : null}
          </div>
        </div>
      </EntryForm>
    </Dialog>
  );
}
