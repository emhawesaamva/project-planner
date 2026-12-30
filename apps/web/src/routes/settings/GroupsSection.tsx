// OWN-D111: Settings, Groups: name and description in place, add, archive and delete. OWN-D146: how many projects each has.
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { Button, Chip, DataTable, Dialog, EmptyState, ErrorState, LoadingState } from '../../components/index.ts';
import type { Column } from '../../components/index.ts';
import { EditGroup, EntryForm, InlineEdit, useEntryWrite, useOpenerFocus, useQuickWrite } from '../../components/entry/index.ts';
import type { FormField } from '../../components/entry/index.ts';
import { useSession } from '../../api/queries.ts';
import { DeleteDialog } from './DeleteDialog.tsx';
import { NO_PROJECTS, countText, groupCounts, groupProjectsPath, groupsOnlyArchived } from './groupCounts.ts';
import { useGroupRecords, useProjectRecords } from './queries.ts';
import { clickFailure, dialogFailure, parseName, parseText, referenceFailure, validateGroup } from './reference.ts';
import type { Group, GroupValues } from './reference.ts';
import { canPlan } from './settings.ts';
import { createGroup, deleteGroup, updateGroup, useThenReread } from './writes.ts';

type Open = { kind: 'add' } | { kind: 'delete'; group: Group } | null;
const FIELDS: readonly FormField<GroupValues>[] = [{ name: 'name', label: 'Name' }, { name: 'description', label: 'Description', optional: true }];

export function GroupsSection() {
  const groups = useGroupRecords();
  const projects = useProjectRecords();
  const session = useSession();
  const thenReread = useThenReread();
  const [open, setOpen] = useState<Open>(null);
  const add = useRef<HTMLButtonElement>(null);
  const intro = useRef<HTMLParagraphElement>(null);
  const remember = useOpenerFocus(open !== null, add);
  const quick = useQuickWrite((error) => clickFailure(error, 'group'));
  const close = () => setOpen(null);
  const write = useEntryWrite((error, action) => dialogFailure(error, 'group', action, ['name', 'description']), close);
  if (groups.isPending) return <LoadingState area="settings" label="Loading the groups" />;
  if (!groups.data) return <ErrorState area="settings" error={groups.error} onRetry={() => void groups.refetch()} />;

  const rows = groups.data;
  const counts = projects.data ? groupCounts(projects.data) : null; // the section does not wait for it, nor fail with it
  const onlyArchived = groupsOnlyArchived(projects.data ?? []);
  const writer = canPlan(session.data);
  const failure = (error: unknown) => referenceFailure(error, 'group', 'save', ['name', 'description']);
  const columns: Column<Group>[] = [
    {
      key: 'name', header: 'Name',
      render: (group) => <>{writer ? (
        <InlineEdit<string> name={`name-${group.id}`} holds="name" label={`name of ${group.name}`} testId={`settings-group-${group.id}-name`} display={group.name} initial={group.name} parse={parseName} same={(value) => value === group.name} save={(value) => thenReread(updateGroup(group, { name: value }), 'filter-options')} failure={failure} currentText={(current) => String(current.name ?? '')} keepMine />
      ) : <span data-testid={`settings-group-${group.id}-name`}>{group.name}</span>}{group.archived ? <> <Chip>Archived</Chip></> : null}</>,
    },
    {
      key: 'description', header: 'Description',
      render: (group) => { const shown = group.description ?? <span className="muted">None</span>; return writer ? (
        <InlineEdit<string | null> name={`description-${group.id}`} label={`description of ${group.name}`} testId={`settings-group-${group.id}-description`} width="wide" display={shown} initial={group.description ?? ''} parse={parseText} same={(value) => value === group.description} save={(value) => thenReread(updateGroup(group, { description: value }), 'filter-options')} failure={failure} currentText={(current) => String(current.description ?? '')} keepMine />
      ) : <span data-testid={`settings-group-${group.id}-description`}>{shown}</span>; },
    },
    {
      key: 'projects', header: 'Projects',
      render: (group) => {
        const testId = `settings-group-${group.id}-projects`;
        if (counts === null) return <span className="muted" data-testid={testId}>{projects.isError ? 'Not available' : 'Loading…'}</span>;
        const count = counts.get(group.id) ?? NO_PROJECTS;
        // OWN-D148: with archived projects only, the Projects screen has nothing to show for the group: the figure stands without a link
        if (count.all === 0 || onlyArchived.has(group.id)) return <span className="muted" data-testid={testId}>{countText(count)}</span>;
        return <Link to={groupProjectsPath(group.id, count)} aria-label={`${countText(count)}, projects of ${group.name}`} data-testid={testId}>{countText(count)}</Link>;
      },
    },
    ...(writer ? [{
      key: 'actions', header: 'Actions',
      render: (group: Group) => (
        <span className="settings-actions">
          <Button size="sm" disabled={quick.isBusy(group.id)} aria-label={`${group.archived ? 'Unarchive' : 'Archive'} ${group.name}`} testId={`settings-group-${group.id}-archive`} onClick={() => void quick.run(group.id, () => thenReread(updateGroup(group, { archived: !group.archived }), 'filter-options'), `Group "${group.name}" ${group.archived ? 'unarchived' : 'archived'}.`)}>{group.archived ? 'Unarchive' : 'Archive'}</Button>
          <Button size="sm" aria-label={`Delete ${group.name}`} testId={`settings-group-${group.id}-delete`} onClick={(event) => { remember(event.currentTarget); setOpen({ kind: 'delete', group }); }}>Delete</Button>
        </span>
      ),
    }] : []),
  ];

  return (
    <>
      <p ref={intro} tabIndex={-1} className="muted" data-testid="settings-groups-intro">An archived group stays on its projects and is no longer offered for others. In plan: proposed, active and paused projects. In all: closed and archived ones too; a group with any of them cannot be deleted.</p>
      {writer ? <p><Button ref={add} variant="primary" testId="settings-group-add" onClick={(event) => { remember(event.currentTarget); setOpen({ kind: 'add' }); }}>Add group</Button></p> : null}
      {quick.error ? <p role="alert" className="field-error" data-testid="settings-error-quick">{quick.error}</p> : null}
      {counts === null && projects.isError ? <p role="alert" className="field-error" data-testid="settings-groups-counts-error">The project counts could not be loaded. <Button size="sm" testId="settings-groups-counts-retry" onClick={() => { intro.current?.focus(); /* the line and its button go while it is asked again */ void projects.refetch(); }}>Try again</Button></p> : null}
      {rows.length === 0 ? <EmptyState area="settings" title="No groups yet" /> : (
        <div className="settings-table"><EditGroup><DataTable columns={columns} rows={rows} rowKey={(group) => group.id} caption="Groups" testId="settings-groups-table" rowTestId={(group) => `settings-group-${group.id}`} regionLabel="Groups table" /></EditGroup></div>
      )}
      <Dialog open={open?.kind === 'add'} title="Add group" testId="dialog-settings-group" onClose={write.close}>
        {open?.kind === 'add' ? (
          <EntryForm<GroupValues>
            testId="settings-groupform"
            fields={FIELDS}
            initial={{ name: '', description: '' }}
            validate={validateGroup}
            pending={write.pending}
            failure={write.failure}
            onCancel={write.close}
            onSubmit={(values) => {
              const name = values.name.normalize('NFC').trim();
              const description = values.description.trim() === '' ? null : values.description.trim();
              void write.run('save', () => thenReread(createGroup({ name, description }), 'filter-options'), `Group "${name}" added.`, 'toast-settings');
            }}
          />
        ) : null}
      </Dialog>
      <DeleteDialog noun="group" record={open?.kind === 'delete' ? rows.find((row) => row.id === open.group.id) ?? open.group : null} remove={(group) => thenReread(deleteGroup(group), 'filter-options')} archive={(group) => thenReread(updateGroup(group, { archived: true }), 'filter-options')} onClose={close} />
      <span className="sr-only" data-testid="settings-ready" />
    </>
  );
}
