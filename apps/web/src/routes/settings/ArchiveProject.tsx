// OWN-D148: Archive project, for the owner, from Settings, Projects. The dialog names the project and says, before anything is written, what leaves the
// plan with it: what it holds, whose load changes, which End dates of other projects move, and the dependencies of other projects that wait on it, by
// name. The figures are the server's dry run of the same change (`changes.preview`), as in the Delete dialog (OWN-D112); nothing is worked out here.
import { useState } from 'react';
import { Button, Dialog, ErrorState, LoadingState } from '../../components/index.ts';
import { EntryConfirm, entryFailure, previewSentences, useEntryWrite } from '../../components/entry/index.ts';
import type { PreviewOp } from '../../components/entry/index.ts';
import { usePreviewAnswer } from '../../components/entry/usePreview.ts';
import { ApiError } from '../../api/errors.ts';
import { useProject } from '../project/queries.ts';
import type { ProjectBundle } from '../project/queries.ts';
import { loadSentence, pendingText } from '../project/statusInfo.ts';
import { heldText } from '../projects/deleteInfo.ts';
import { ARCHIVE_KEPT, ARCHIVE_LEAVES, ARCHIVE_WORK, NO_ONE_WAITS, archiveWaiting } from './reference.ts';
import { archiveProject } from './writes.ts';

const archivePreview = (project: { id: string; version: number }): PreviewOp[] => [{ op: 'update', entity: 'projects', id: project.id, expectedVersion: project.version, data: { archived: true } }];

function ArchiveForm({ live, onClose }: { live: ProjectBundle; onClose: () => void }) {
  const [opened] = useState(live);
  const [rebased, setRebased] = useState(false);
  const bundle = rebased ? live : opened; // after a refusal: what it holds now, read again
  const { project } = bundle;
  const write = useEntryWrite((error) => {
    if (error instanceof ApiError && error.status === 403) return { message: 'Only the owner can archive a project. Nothing was changed.', fields: {}, conflict: false, current: null };
    const failure = entryFailure(error, { noun: 'project', action: 'save' });
    if (!failure.conflict) return failure;
    setRebased(true);
    return { ...failure, message: 'Someone changed this project since you opened this. Nothing was archived. Check what it holds now, then archive it again.' };
  }, onClose);
  const answer = usePreviewAnswer(archivePreview(project));
  const data = answer.state === 'ready' && answer.data.valid ? answer.data : null;
  const others = data?.impact ? previewSentences({ ...data, impact: { ...data.impact, finishChanges: data.impact.finishChanges.filter((change) => change.projectId !== project.id), milestoneChanges: data.impact.milestoneChanges.filter((change) => change.projectId !== project.id) } }, project.id) ?? [] : [];
  return (
    <Dialog open title="Archive project" testId="dialog-project-archive" onClose={write.close}>
      <EntryConfirm
        testId="project-archiveform"
        confirmLabel="Archive project"
        pending={write.pending}
        failure={write.failure}
        onCancel={write.close}
        onConfirm={() => void write.run('save', () => archiveProject(project), `Project "${project.title}" archived. It is listed in Settings, under Projects.`, 'toast-project-archive')}
      >
        <p>Archive the project <strong>{project.title}</strong> ({project.key})?</p>
        <p data-testid="project-archiveform-holds">{heldText(bundle).replace('Deleted with it:', 'Archived with it:')}</p>
        <div role="status" className="project-status-effect" data-testid="project-archiveform-effect">
          <ul>
            <li>{ARCHIVE_LEAVES}</li>
            <li>{ARCHIVE_WORK}</li>
            {data?.impact ? [loadSentence(data.impact.load.changedCells), ...others.map((line) => (line.startsWith('No End date') ? 'No other End date moves.' : `${line}.`)), archiveWaiting(data.warnings) ?? NO_ONE_WAITS].map((line) => <li key={line}>{line}</li>) : <li className="muted">{pendingText(answer)}</li>}
          </ul>
        </div>
        <p>{ARCHIVE_KEPT}</p>
      </EntryConfirm>
    </Dialog>
  );
}

export function ArchiveProjectDialog({ projectKey, onClose }: { projectKey: string; onClose: () => void }) {
  const project = useProject(projectKey);
  // The dialog is about the project as it is now: a copy the project page left in the cache that a later write made stale (an undo, say) is read again
  // first, or the first Archive would be refused as a version conflict. Once the form is up it stays up.
  const [ready, setReady] = useState(false);
  if (!ready && project.data !== undefined && (project.isFetchedAfterMount || !project.isStale)) setReady(true);
  if (ready && project.data) return <ArchiveForm live={project.data} onClose={onClose} />;
  return (
    <Dialog open title="Archive project" testId="dialog-project-archive" onClose={onClose}>
      {project.isError && !project.isFetching ? <ErrorState area="project-archive" error={project.error} onRetry={() => void project.refetch()} /> : <LoadingState area="project-archive" rows={3} label="Loading the project" />}
      <div className="dialog-actions"><Button testId="dialog-project-archive-close" onClick={onClose}>Close</Button></div>
    </Dialog>
  );
}
