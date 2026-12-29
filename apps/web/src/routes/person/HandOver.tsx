// OWN-D169: "Hand over…" on a project row of the Person page. The dialog is the one of the project page (OWN-D156), for ONE project (OWN-D152, OWN-D155); this
// reads that project when it is asked for, so the dialog has its people and its dependencies with their versions.
import { useState } from 'react';
import { Button, Dialog, ErrorState, LoadingState } from '../../components/index.ts';
import { HandoverDialog } from '../handover/HandoverDialog.tsx';
import type { ProjectBundle } from '../project/queries.ts';
import { useProject } from '../project/queries.ts';
import type { PersonAssignment } from './person.ts';

interface Props { person: { id: string; name: string }; assignment: PersonAssignment; onClose: () => void }

function Ready({ bundle, person, assignment, onClose }: Props & { bundle: ProjectBundle }) {
  // as it was opened: the row is gone from the page before the dialog closes
  const [opened] = useState(() => ({ id: assignment.assignmentId, version: assignment.assignmentVersion, personId: person.id, role: assignment.role, allocationPercent: assignment.allocationPercent }));
  return <HandoverDialog projectId={bundle.project.id} assignment={opened} name={person.name} assignments={bundle.assignments} dependencies={bundle.dependencies} onClose={onClose} />;
}

export function HandOver(props: Props) {
  const { assignment, onClose } = props;
  const project = useProject(assignment.projectKey);
  if (project.data) return <Ready {...props} bundle={project.data} />;
  return (
    <Dialog open title="Hand over" testId="dialog-person-handover-loading" onClose={onClose}>
      {project.isError ? <ErrorState area="person-handover" error={project.error} onRetry={() => void project.refetch()} /> : <LoadingState area="person-handover" rows={3} label={`Loading ${assignment.title}`} />}
      <div className="dialog-actions"><Button testId="person-handover-close" onClick={onClose}>Close</Button></div>
    </Dialog>
  );
}
