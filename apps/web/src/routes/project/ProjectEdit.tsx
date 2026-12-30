// R2-PAGE step 2: one header fact (or the Plan brief) of the project, edited in place through the edit host. The field's rules are in
// `projectFields.ts`; this file only joins them to the host, the write (`projects.update`, `If-Match`) and the preview line.
import type { ReactNode } from 'react';
import { InlineEdit } from '../../components/entry/index.ts';
import type { PreviewAnswer } from '../../components/entry/index.ts';
import { useGoalOptions, useGroupOptions, useSettings, useToday } from '../../api/queries.ts';
import { patchProject, updateProject } from './entryWrites.ts';
import { NOT_CHECKED, NOT_CHECKED_EVENT, canCarry, carriedText, carryLabel, carryNotice } from './startCarry.ts';
import type { StartItems } from './startCarry.ts';
import { currentFieldText, fieldSpec, projectFailure, projectPreview } from './projectFields.ts';
import type { FieldContext, ProjectField } from './projectFields.ts';
import type { ProjectDoc, UnitContext } from './project.ts';

/** What the fields read from outside the project: the server's today, the fiscal year, the unit toggle, the goals and groups on offer. */
export function useFieldContext(units: UnitContext): FieldContext {
  const today = useToday();
  const settings = useSettings();
  const goals = useGoalOptions();
  const groups = useGroupOptions();
  return {
    today: today.data ?? '',
    fiscalYearStartMonth: settings.data?.fiscalYearStartMonth ?? 1,
    units,
    goals: [...(goals.data ?? [])].filter((goal) => !goal.archived).sort((a, b) => a.sortOrder - b.sortOrder).map((goal) => ({ id: goal.id, name: goal.name })),
    groups: (groups.data ?? []).filter((group) => !group.archived).map((group) => ({ id: group.id, name: group.name })),
  };
}

interface Props {
  field: ProjectField;
  project: ProjectDoc;
  context: FieldContext;
  /** What the page shows for the value. */
  display: ReactNode;
  affordance?: 'value' | 'text';
  /** The start date only (P5, OWN-D76): the dated items that go with it. */
  items?: StartItems;
}

export function ProjectEdit({ field, project, context, display, affordance = 'value', items }: Props) {
  const spec = fieldSpec(field, project, context);
  // P5 (OWN-D76): the planner is told what goes with a new start date before the save, may leave it all where it is, and is told after the save what moved
  const carries = field === 'startDate' && items !== undefined && canCarry(project, items);
  const patchOf = (value: unknown, carry: boolean) => (carry ? spec.patch(value) : { ...spec.patch(value), carry: false });
  const saveStart = async (value: unknown, carry: boolean) => {
    const written = await patchProject(project, patchOf(value, carry));
    return { ...written, said: carriedText(written.sideEffects, project, value as string | null, carry), toastId: 'toast-startdate' };
  };
  const quiet = field === 'brief' || field === 'healthNote' || field === 'summary';
  return (
    <InlineEdit<unknown>
      name={field}
      label={spec.label}
      testId={`project-edit-${field.toLowerCase()}`}
      display={display}
      affordance={affordance}
      keepDisplay={field === 'title'} // OWN-D137: the page keeps its heading while the title is edited
      initial={spec.initial}
      editor={spec.editor}
      {...(spec.holds ? { holds: spec.holds } : {})}
      options={spec.options}
      width={spec.width}
      parse={spec.parse}
      same={spec.same}
      save={(value, carry) => (field === 'startDate' ? saveStart(value, carry) : updateProject(project, spec.patch(value)))}
      failure={(error) => projectFailure(error, field)}
      currentText={(current) => currentFieldText(spec, current)}
      keepMine // OWN-D126 (UI-171)
      {...(quiet ? {} : { pendingText: (value: unknown) => (field === 'title' ? null : spec.text({ ...project, [field]: value })) })}
      {...(spec.calendar ? { calendar: { today: context.today } } : {})}
      {...(spec.preview ? { preview: { projectId: project.id, operations: (value: unknown, carry: boolean) => projectPreview(project, patchOf(value, carry)) } } : {})}
      {...(carries && items ? {
        choice: {
          name: 'carry',
          label: carryLabel(project),
          notice: (answer: PreviewAnswer, value: unknown, carry: boolean) => (answer.state === 'ready' ? carryNotice(answer.data, project, value as string | null, items, carry) : answer.state === 'failed' && carry ? (project.type === 'event' ? NOT_CHECKED_EVENT : NOT_CHECKED) : ''),
        },
      } : {})}
    />
  );
}
