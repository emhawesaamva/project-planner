// OWN-D141: the allocation % of one person on one project, edited in place: the one editor of the project page (Assignments), the Person page and the
// drawer of a Load cell. It writes `assignments.update` with the assignment's version; a changed value is previewed by the server first (OWN-D123).
import type { ReactNode } from 'react';
import { InlineEdit } from '../../components/entry/index.ts';
import type { PreviewData } from '../../components/entry/index.ts';
import type { Written } from '../../api/writes.ts';
import { allocationText, assignmentPreview, cellFailure, currentCellText, parseAllocation } from './assignmentForm.ts';
import { updateAssignment } from './entryWrites.ts';

interface Props {
  assignment: { id: string; version: number; allocationPercent: number | null };
  /** "allocation of Avery on Alpha Upgrade": the field's name, and the toast's. */
  label: string;
  testId: string;
  display: ReactNode;
  /** The project whose page this is; empty elsewhere, so that every End date in the preview is named by its project. */
  projectId: string;
  /** What the preview line says before the End dates. */
  say?: (data: PreviewData) => string[];
  /** Given the server's answer while a value is typed. Keep it stable. */
  onPreview?: (data: PreviewData | null) => void;
  /** Holds the write until the server has answered (a drawer that must not close on a refusal). */
  during?: (work: Promise<Written>) => Promise<Written>;
}

export function AllocationEdit({ assignment, label, testId, display, projectId, say, onPreview, during = (work) => work }: Props) {
  return (
    <InlineEdit<number | null>
      name={`allocation-${assignment.id}`}
      label={label}
      testId={testId}
      display={display}
      initial={allocationText(assignment.allocationPercent)}
      width="short"
      parse={parseAllocation}
      same={(value) => value === assignment.allocationPercent}
      save={(value) => during(updateAssignment(assignment, { allocationPercent: value }))}
      failure={(error) => cellFailure(error, 'allocation')}
      currentText={(current) => currentCellText('allocation', current)}
      keepMine
      pendingText={(value) => (value === null ? 'No allocation' : allocationText(value))}
      preview={{ projectId, operations: (value) => assignmentPreview({ kind: 'allocation', assignment, allocationPercent: value }), ...(say ? { say } : {}) }}
      {...(onPreview ? { onPreview } : {})}
    />
  );
}
