// R2-PAGE step 6: the Add / Edit dialog of a dependency, the Resolve dialog and the Delete confirmation (OWN-D66), after the Waits form (OWN-D26).
import { useState } from 'react';
import { Dialog } from '../../components/index.ts';
import { EntryConfirm, EntryForm, listLoad, useEntryWrite } from '../../components/entry/index.ts';
import type { FormField } from '../../components/entry/index.ts';
import { usePeopleOptions } from '../../api/queries.ts';
import { createDependency, deleteDependency, resolveDependency, updateDependency } from './entryWrites.ts';
import {
  ARCHIVED, EMPTY_DEPENDENCY, OWNER_TEXT, RESTRICTED, bodyOf, changedFields, dependencyFailure, milestoneChoices, ownMilestoneChoices, ownerOptions, readNeedBy, readResolvedAgain, readResolvedOn, settle, targetOptions, typeOptions,
  validateDependency, valuesOf,
} from './dependencyForm.ts';
import type { DependencyValues } from './dependencyForm.ts';
import { useProjectOptions, useTargetProjects } from './queries.ts';
import type { Dependency, Milestone } from './project.ts';

export type DependencyDialogState = { kind: 'add' } | { kind: 'edit'; dependency: Dependency } | { kind: 'resolve'; dependency: Dependency } | { kind: 'delete'; dependency: Dependency };

interface Props {
  state: DependencyDialogState | null;
  projectId: string;
  /** The section's rows as the page holds them now: a save after a version conflict names the version read then (OWN-D126). */
  rows: readonly Dependency[];
  milestones: readonly Milestone[];
  dates: { today: string; fiscalYearStartMonth: number };
  onClose: () => void;
}

interface ResolveValues extends Record<string, string> { resolvedOn: string }

export function DependencyDialogs({ state, projectId, rows, milestones, dates, onClose }: Props) {
  const [target, setTarget] = useState<string | null>(null); // the target project chosen in the open form; null: as stored
  const done = () => { setTarget(null); onClose(); };
  const write = useEntryWrite((error, action) => dependencyFailure(error, action, state?.kind === 'resolve' ? 'resolve' : action), done);
  const form = state !== null && (state.kind === 'add' || state.kind === 'edit') ? state : null;
  const resolving = state !== null && state.kind === 'resolve' ? state.dependency : null;
  const removal = state !== null && state.kind === 'delete' ? state.dependency : null;
  const stored = form?.kind === 'edit' ? form.dependency : undefined;
  const initial = stored ? valuesOf(stored) : EMPTY_DEPENDENCY;
  const people = usePeopleOptions();
  const projects = useProjectOptions(form !== null);
  const chosen = target ?? initial.targetProjectId;
  const targetId = form !== null && chosen !== '' && chosen !== RESTRICTED && chosen !== ARCHIVED ? chosen : null;
  const [targetProject] = useTargetProjects(targetId === null ? [] : [targetId]);
  const targetMilestones = targetProject?.data?.milestones ?? [];

  const fields: FormField<DependencyValues>[] = [
    { name: 'type', label: 'Type', kind: 'select', options: typeOptions() },
    { name: 'title', label: 'Depends on' },
    { name: 'targetProjectId', label: 'Target project', kind: 'select', optional: true, hidden: (values) => values.type !== 'project', list: listLoad(projects, 'projects'), options: (values) => targetOptions(projects.data ?? [], projectId, values.targetProjectId) },
    {
      name: 'targetMilestoneId', label: 'Target milestone', kind: 'select', optional: true,
      hidden: (values) => values.type !== 'project' || values.targetProjectId === '' || values.targetProjectId === RESTRICTED || values.targetProjectId === ARCHIVED,
      list: listLoad(targetProject, 'target milestones'), // P2 (OWN-D69): no save without the milestone while its list is on the way
      options: milestoneChoices(targetMilestones, 'The whole project'),
    },
    { name: 'milestoneId', label: 'Needed for milestone', kind: 'select', optional: true, options: ownMilestoneChoices(milestones) },
    { name: 'needBy', label: 'Needed by', kind: 'date', optional: true },
    { name: 'owner', label: 'Owner', kind: 'select', optional: true, list: listLoad(people, 'people'), options: (values) => ownerOptions(people.data ?? [], values.owner) },
    { name: 'ownerText', label: "Owner's name", hidden: (values) => values.owner !== OWNER_TEXT },
    { name: 'resolvedOn', label: 'Resolved on', kind: 'date', optional: stored?.resolvedOn == null, hint: 'The day it was really resolved.', hidden: () => stored?.status !== 'resolved' }, // P6 (OWN-D77)
  ];

  return (
    <>
      <Dialog open={form !== null} title={form?.kind === 'edit' ? 'Edit dependency' : 'Add dependency'} testId="dialog-dependency-form" onClose={write.close}>
        {form ? (
          <EntryForm<DependencyValues>
            key={form.kind === 'edit' ? form.dependency.id : 'add'}
            testId="project-dependencyform"
            today={dates.today}
            fields={fields}
            initial={initial}
            settle={settle}
            onValues={(values) => setTarget(values.targetProjectId)}
            validate={(values) => validateDependency(values, dates, projectId, stored)}
            read={(field, values) => (field === 'needBy' ? readNeedBy(values, dates, stored) : field === 'resolvedOn' && stored ? readResolvedAgain(values, dates, stored) : null)}
            pending={write.pending}
            failure={write.failure}
            onCancel={write.close}
            onSubmit={(values) => {
              const body = bodyOf(values, dates, stored);
              if (form.kind === 'add') { void write.run('save', () => createDependency(projectId, body), `Dependency "${body.title}" added.`, 'toast-dependency'); return; }
              const patch = changedFields(form.dependency, values, dates, write.latest(form.dependency, rows));
              if (Object.keys(patch).length === 0) { write.close(); return; }
              void write.run('save', () => updateDependency(write.latest(form.dependency, rows), patch), `Dependency "${body.title}" saved.`, 'toast-dependency');
            }}
          />
        ) : null}
      </Dialog>
      <Dialog open={resolving !== null} title="Resolve dependency" testId="dialog-dependency-resolve" onClose={write.close}>
        {resolving ? (
          <EntryForm<ResolveValues>
            key={resolving.id}
            testId="project-dependencyform-resolve"
            today={dates.today}
            fields={[{ name: 'resolvedOn', label: 'Resolved on', kind: 'date', optional: true, hint: 'The day it was really resolved. Leave empty for today.' }]}
            initial={{ resolvedOn: '' }}
            validate={(values) => { const read = readResolvedOn(values.resolvedOn, dates); return read.ok ? {} : { resolvedOn: read.error }; }}
            read={(_field, values) => readResolvedOn(values.resolvedOn, dates)}
            pending={write.pending}
            failure={write.failure}
            saveLabel="Resolve"
            onCancel={write.close}
            onSubmit={(values) => {
              const read = readResolvedOn(values.resolvedOn, dates);
              void write.run('save', () => resolveDependency(write.latest(resolving, rows), read.ok ? read.value : null), `Dependency "${resolving.title}" resolved.`, 'toast-dependency');
            }}
          >
            <p className="entry-line">Mark <strong>{resolving.title}</strong> as resolved.</p>
          </EntryForm>
        ) : null}
      </Dialog>
      <Dialog open={removal !== null} title="Delete dependency" testId="dialog-dependency-delete" onClose={write.close}>
        {removal ? (
          <EntryConfirm
            testId="project-dependencyform-delete"
            confirmLabel="Delete dependency"
            pending={write.pending}
            failure={write.failure}
            onCancel={write.close}
            onConfirm={() => void write.run('delete', () => deleteDependency(write.latest(removal, rows)), `Dependency "${removal.title}" deleted.`, 'toast-dependency')}
          >
            <p>Delete the dependency <strong>{removal.title}</strong>? It leaves the Dependencies tracker. No date moves.</p>
          </EntryConfirm>
        ) : null}
      </Dialog>
    </>
  );
}
