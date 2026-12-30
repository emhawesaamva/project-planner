// OWN-D119: Settings, Projects: every project that is not deleted, closed ones too, and Delete for the owner. The dialog, its pre-flight and the write
// are those of the Projects screen (OWN-D112). The dialog is mounted here, not in a row: the row is gone when its write is done.
// OWN-D148: this is the one screen that lists archived projects. Each is marked "Archived"; the owner archives a project here (a dialog that says what
// leaves the plan with it) and unarchives one with one press; both are one change set with Undo. "Show" narrows the list.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Button, Chip, DataTable, EmptyState, ErrorState, LoadingState } from '../../components/index.ts';
import type { Column } from '../../components/index.ts';
import { useOpenerFocus, useQuickWrite } from '../../components/entry/index.ts';
import { labelOf } from '../../components/labels.ts';
import { useSession } from '../../api/queries.ts';
import { DeleteProjectDialog } from '../projects/DeleteProject.tsx';
import { ArchiveProjectDialog } from './ArchiveProject.tsx';
import { useGroupRecords, useProjectRecords } from './queries.ts';
import { NONE_SHOWN, PROJECT_SHOW, archiveFailure, countShown, projectRows, shownProjects, unarchivedText } from './reference.ts';
import type { ProjectListRow, ProjectShow } from './reference.ts';
import { isOwner } from './settings.ts';
import { unarchiveProject } from './writes.ts';

type Open = { kind: 'delete' | 'archive'; key: string; archived: boolean } | null;

export function ProjectsSection() {
  const projects = useProjectRecords();
  const groups = useGroupRecords();
  const session = useSession();
  const [open, setOpen] = useState<Open>(null);
  const [show, setShow] = useState<ProjectShow>('all');
  const intro = useRef<HTMLParagraphElement>(null);
  const table = useRef<HTMLDivElement>(null);
  const remember = useOpenerFocus(open !== null, intro);
  const quick = useQuickWrite((error) => archiveFailure(error, 'unarchive'));
  // The Unarchive button is off while its write runs, which takes the keyboard from it. Once the row is drawn again the keyboard goes to the button that
  // stands there now (Archive, or Unarchive again after a refusal), unless the reader has moved it meanwhile.
  const [refocus, setRefocus] = useState<string | null>(null);
  useEffect(() => {
    if (refocus === null) return;
    if (document.activeElement === null || document.activeElement === document.body) {
      const next = table.current?.querySelector<HTMLElement>(`[data-testid="settings-project-${refocus}-archive"], [data-testid="settings-project-${refocus}-unarchive"]`);
      (next ?? intro.current)?.focus();
    }
    setRefocus(null);
  }, [refocus]);
  if (projects.isPending || groups.isPending) return <LoadingState area="settings" label="Loading the projects" />;
  if (!projects.data) return <ErrorState area="settings" error={projects.error} onRetry={() => void projects.refetch()} />;
  if (!groups.data) return <ErrorState area="settings" error={groups.error} onRetry={() => void groups.refetch()} />;

  const owner = isOwner(session.data);
  const all = projectRows(projects.data, groups.data);
  // the filter is offered while a project is archived; with none it has nothing to tell apart, and the list is all of them
  const anyArchived = all.some((row) => row.archived);
  const showing: ProjectShow = anyArchived ? show : 'all';
  const rows = shownProjects(all, showing);
  const unarchive = async (row: ProjectListRow) => {
    await quick.run(row.id, () => unarchiveProject(row), unarchivedText(row), 'toast-project-unarchive');
    setRefocus(row.key);
  };
  const columns: Column<ProjectListRow>[] = [
    {
      key: 'title', header: 'Title',
      // an archived project has no page: its title is text, and the word beside it says why
      render: (row) => (row.archived
        ? <><span data-testid={`settings-project-${row.key}-title`}>{row.title}</span> <Chip testId={`settings-project-${row.key}-archived`}>Archived</Chip></>
        : <Link to={`/projects/${row.key}`} data-testid={`settings-project-${row.key}-title`}>{row.title}</Link>),
    },
    { key: 'key', header: 'Key', render: (row) => row.key },
    { key: 'lifecycle', header: 'Lifecycle', render: (row) => labelOf('lifecycle', row.lifecycle) },
    { key: 'group', header: 'Group', render: (row) => row.groupName ?? <span className="muted">None</span> },
    ...(owner ? [{
      key: 'actions', header: 'Actions',
      render: (row: ProjectListRow) => (
        <span className="settings-actions">
          {row.archived
            ? <Button size="sm" disabled={quick.isBusy(row.id)} aria-label={`Unarchive ${row.title}`} testId={`settings-project-${row.key}-unarchive`} onClick={() => void unarchive(row)}>{quick.isBusy(row.id) ? 'Unarchiving…' : 'Unarchive'}</Button>
            : <Button size="sm" aria-label={`Archive ${row.title}`} testId={`settings-project-${row.key}-archive`} onClick={(event) => { remember(event.currentTarget); setOpen({ kind: 'archive', key: row.key, archived: false }); }}>Archive</Button>}
          <Button size="sm" aria-label={`Delete ${row.title}`} testId={`settings-project-${row.key}-delete`} onClick={(event) => { remember(event.currentTarget); setOpen({ kind: 'delete', key: row.key, archived: row.archived }); }}>Delete</Button>
        </span>
      ),
    }] : []),
  ];
  return (
    <>
      <p ref={intro} tabIndex={-1} className="muted" data-testid="settings-projects-intro">Every project, closed ones too. An archived project is out of the plan and on no other screen until it is unarchived here; nothing of it is deleted. A deleted project can be restored from <Link to="/settings/trash">Trash</Link>, until the owner deletes it there permanently.{owner ? '' : ' Only the owner can archive, unarchive, delete or restore one.'}</p>
      {anyArchived ? (
        <p className="settings-projects-show">
          <label htmlFor="settings-projects-show">Show</label>{' '}
          <select id="settings-projects-show" data-testid="settings-projects-show" value={showing} onChange={(event) => setShow(event.target.value as ProjectShow)}>
            {PROJECT_SHOW.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>{' '}
          <span className="muted" role="status" data-testid="settings-projects-count">{countShown(rows.length, all.length, showing)}</span>
        </p>
      ) : null}
      {quick.error ? <p role="alert" className="field-error" data-testid="settings-error-quick">{quick.error}</p> : null}
      {rows.length === 0 ? <EmptyState area="settings" title={all.length === 0 ? NONE_SHOWN.all : NONE_SHOWN[showing]} /> : (
        <div className="settings-table" ref={table}><DataTable columns={columns} rows={rows} rowKey={(row) => row.id} caption="Projects" testId="settings-projects-table" rowTestId={(row) => `settings-project-${row.key}`} regionLabel="Projects table" /></div>
      )}
      {open?.kind === 'delete' ? <DeleteProjectDialog projectKey={open.key} archived={open.archived} onClose={() => setOpen(null)} /> : null}
      {open?.kind === 'archive' ? <ArchiveProjectDialog projectKey={open.key} onClose={() => setOpen(null)} /> : null}
      <span className="sr-only" data-testid="settings-ready" />
    </>
  );
}
