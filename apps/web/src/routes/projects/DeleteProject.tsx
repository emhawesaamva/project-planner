// OWN-D112 (UI-721, UI-305, P03-AC-21): Delete project, for the owner. The dialog names the project and says, before the delete, what it holds, who waits
// on it and what its going would change (the server's dry run). There is no Undo control here (UI-922).
import { useEffect, useState } from 'react';
import { Button, Dialog, ErrorState, LoadingState } from '../../components/index.ts';
import { EntryConfirm, entryFailure, previewSentences, useEntryWrite } from '../../components/entry/index.ts';
import { usePreviewAnswer } from '../../components/entry/usePreview.ts';
import { useToday } from '../../api/queries.ts';
import { useProject } from '../project/queries.ts';
import type { ProjectBundle } from '../project/queries.ts';
import { loadSentence, pendingText, warningSentences } from '../project/statusInfo.ts';
import { KEPT, LEAVES, LEAVES_ARCHIVED, deletePreview, heldText } from './deleteInfo.ts';
import { deleteProject } from './writes.ts';

function DeleteForm({ live, onClose }: { live: ProjectBundle; onClose: () => void }) {
  const today = useToday();
  const [opened] = useState(live);
  const [rebased, setRebased] = useState(false);
  const bundle = rebased ? live : opened; // after a refusal: what it holds now, read again
  const { project } = bundle;
  const write = useEntryWrite((error) => {
    const failure = entryFailure(error, { noun: 'project', action: 'delete' });
    if (!failure.conflict) return failure;
    setRebased(true);
    return { ...failure, message: 'Someone changed this project since you opened this. Nothing was deleted. Check what it holds now, then delete it again.' };
  }, onClose);
  const answer = usePreviewAnswer(deletePreview(project));
  const data = answer.state === 'ready' && answer.data.valid ? answer.data : null;
  const others = data?.impact ? previewSentences({ ...data, impact: { ...data.impact, finishChanges: data.impact.finishChanges.filter((change) => change.projectId !== project.id), milestoneChanges: data.impact.milestoneChanges.filter((change) => change.projectId !== project.id) } }, project.id) ?? [] : [];
  return (
    <Dialog open title="Delete project" testId="dialog-project-delete" onClose={write.close}>
      <EntryConfirm
        testId="project-deleteform"
        confirmLabel="Delete project"
        pending={write.pending}
        failure={write.failure}
        onCancel={write.close}
        onConfirm={() => void write.run('delete', () => deleteProject(project), `Project "${project.title}" deleted. It can be restored in Settings, under Trash.`, 'toast-project-delete')}
      >
        <p>Delete the project <strong>{project.title}</strong> ({project.key})?</p>
        <p data-testid="project-deleteform-holds">{heldText(bundle)}</p>
        <div role="status" className="project-status-effect" data-testid="project-deleteform-effect">
          <ul>
            <li>{project.archived ? LEAVES_ARCHIVED : LEAVES}</li>
            {data?.impact ? [loadSentence(data.impact.load.changedCells), ...warningSentences(data.warnings, bundle, today.data ?? ''), ...others.map((line) => (line.startsWith('No End date') ? 'No other End date moves.' : `${line}.`))].map((line) => <li key={line}>{line}</li>) : <li className="muted">{pendingText(answer)}</li>}
          </ul>
        </div>
        <p>{KEPT}</p>
      </EntryConfirm>
    </Dialog>
  );
}

/** `archived` (OWN-D148, Settings, Projects only): the project is archived, so it is read with `archived=include`; its own page would not find it. */
export function DeleteProjectDialog({ projectKey, archived = false, onClose }: { projectKey: string; archived?: boolean; onClose: () => void }) {
  const project = useProject(projectKey, { archived });
  // OWN-D150 (h): the dialog is about the project as it is now. A page may have left a copy of it in the cache, and the project may have changed since, here
  // or elsewhere: it is read again before the form opens, or the first Delete would be refused as a version conflict. Once the form is up it stays up.
  const [ready, setReady] = useState(false);
  const { refetch } = project;
  useEffect(() => {
    let open = true;
    void refetch().finally(() => { if (open) setReady(true); });
    return () => { open = false; };
  }, [refetch]);
  if (ready && project.data) return <DeleteForm live={project.data} onClose={onClose} />;
  return (
    <Dialog open title="Delete project" testId="dialog-project-delete" onClose={onClose}>
      {project.isError && !project.isFetching ? <ErrorState area="project-delete" error={project.error} onRetry={() => void project.refetch()} /> : <LoadingState area="project-delete" rows={3} label="Loading the project" />}
      <div className="dialog-actions"><Button testId="dialog-project-delete-close" onClick={onClose}>Close</Button></div>
    </Dialog>
  );
}
