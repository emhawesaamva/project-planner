// R3-NAV (OWN-D147, UI-135): quick add. "+ Add" in the header, or the key N, opens the small dialog "Add…" with three choices: Project, Milestone, Task.
// Project is the New project dialog of the Projects screen. Milestone and Task first ask for the project (the one whose page is open is chosen already),
// then show the Add milestone / Add task dialog of the project page itself: the same component, so the same fields, rules and words. A save is one
// change set; its toast has Undo and the link Open. "Add another" keeps the dialog for the next one. For the owner and a planner only.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api, unwrapRead } from '../api/client.ts';
import { useSettings } from '../api/queries.ts';
import type { OpenLink } from '../api/writes.ts';
import { Button, Dialog, useToasts } from '../components/index.ts';
import { ShellUnsavedGuard } from '../components/entry/index.ts';
import { NOT_A_CREDENTIAL } from '../components/notACredential.ts';
import { NewProjectForm } from '../routes/projects/NewProject.tsx';
import { MilestoneDialogs } from '../routes/project/MilestoneDialogs.tsx';
import { TaskDialogs } from '../routes/project/TaskDialogs.tsx';
import { useEntryDates } from '../routes/project/Sections.tsx';
import { useProject } from '../routes/project/queries.ts';
import { milestoneOrder, projectRowHref } from '../routes/project/project.ts';
import type { UnitContext } from '../routes/project/project.ts';
import { usePrefs } from './prefs.ts';
import { ADD_KINDS, kindWord, narrowed, noneText, offered, picked, prefilled } from './quickAdd.ts';
import type { AddKind, AddProject } from './quickAdd.ts';

type ItemKind = Exclude<AddKind, 'project'>;
type Step = { at: 'choose' } | { at: 'project'; kind: ItemKind } | { at: 'form'; kind: 'project' } | { at: 'form'; kind: ItemKind; project: AddProject };

/** The open projects, read while the dialog asks for one. Projects alone: 200 at a time. */
function useAddProjects(enabled: boolean) {
  return useQuery({
    queryKey: ['quick-add-projects'],
    enabled,
    queryFn: async (): Promise<AddProject[]> => {
      const rows: AddProject[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 10; page += 1) {
        const body = await unwrapRead(() => api.GET('/projects', { params: { query: { fields: 'id,key,title,type,lifecycle', limit: 200, ...(cursor ? { cursor } : {}) } } }));
        rows.push(...body.data.map((row) => ({ id: row.id, key: row.key, title: row.title, type: row.type, lifecycle: row.lifecycle })));
        if (!body.page.hasMore || !body.page.nextCursor) break;
        cursor = body.page.nextCursor;
      }
      return rows;
    },
  });
}

function ProjectPicker({ kind, onBack, onPick }: { kind: ItemKind; onBack: () => void; onPick: (project: AddProject) => void }) {
  const projects = useAddProjects(true);
  const { pathname } = useLocation();
  const [typed, setTyped] = useState('');
  const [chosen, setChosen] = useState<string | null>(null); // null: not chosen by hand yet, so the open page's project stands
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { box.current?.focus(); }, []); // the button that led here is gone
  const all = offered(projects.data ?? [], kind);
  const shown = narrowed(all, typed);
  const take = picked(shown, chosen ?? prefilled(all, pathname)?.id ?? null);
  const word = kindWord(kind);
  return (
    <form className="entry-form shell-add-picker" data-testid="shell-add-picker" onSubmit={(event) => { event.preventDefault(); if (take) onPick(take); }}>
      <div className="field">
        <label htmlFor="shell-add-find">Project for the new {word}</label>
        <input {...NOT_A_CREDENTIAL} ref={box} id="shell-add-find" type="search" data-testid="shell-add-find" placeholder="Type to narrow the list" value={typed} aria-controls="shell-add-projects" onChange={(event) => setTyped(event.target.value)} />
      </div>
      {projects.isPending ? <p role="status" className="muted entry-line" data-testid="shell-add-loading">Loading the projects…</p> : null}
      {projects.isError && !projects.data ? (
        <p className="entry-line"><span role="alert" className="field-error">The projects could not be loaded.</span>{' '}<Button size="sm" testId="shell-add-retry" onClick={() => void projects.refetch()}>Try again</Button></p>
      ) : null}
      {projects.data ? (
        shown.length === 0 ? <p role="status" className="entry-line" data-testid="shell-add-none">{noneText(kind, all.length > 0)}</p> : (
          <div className="field">
            <label htmlFor="shell-add-projects" className="sr-only">Projects that match</label>
            <select id="shell-add-projects" size={Math.min(8, Math.max(2, shown.length))} data-testid="shell-add-projects" value={take?.id ?? ''} onChange={(event) => setChosen(event.target.value)} onDoubleClick={() => { if (take) onPick(take); }}>
              {shown.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}
            </select>
            <p role="status" className="muted entry-line" data-testid="shell-add-count">{shown.length === all.length ? `${all.length} open ${all.length === 1 ? 'project' : 'projects'}` : `${shown.length} of ${all.length} open projects`}{take ? `. Chosen: ${take.title}` : ''}</p>
          </div>
        )
      ) : null}
      <div className="dialog-actions">
        <Button testId="shell-add-back" onClick={onBack}>Back</Button>
        <Button type="submit" variant="primary" testId="shell-add-continue" disabled={!take}>Continue</Button>
      </div>
    </form>
  );
}

interface ItemProps { kind: ItemKind; project: AddProject; quick: { extra: ReactNode; added: (href: string) => OpenLink }; onClose: () => void }

/** The project page's dialog does not name the project (on that page it need not): from quick add it is said under the fields. */
const inProject = (project: AddProject, extra: ReactNode): ReactNode => (
  <>
    <p className="entry-line" data-testid="shell-add-project">Project: <strong>{project.title}</strong></p>
    {extra}
  </>
);

/** The project page's own Add dialog for the chosen project, once that project is read (the page's read, so it is there already on its own page). */
function ItemForm({ kind, project, quick, onClose }: ItemProps) {
  const bundle = useProject(project.key);
  const dates = useEntryDates();
  const settings = useSettings();
  const prefs = usePrefs();
  // OWN-D171: how many there were when the form opened, as on the project page. The page is read again while the form is open; after a lost answer the milestone
  // it added would be counted, the number on screen would not be the last any more, and Add would send another milestone instead of the same one
  const milestones = bundle.data ? milestoneOrder(bundle.data.milestones.filter((milestone) => milestone.kind === 'milestone')) : null;
  const [count, setCount] = useState<number | null>(null);
  if (count === null && milestones !== null) setCount(milestones.length);
  const units: UnitContext = { units: prefs.units ?? settings.data?.unitDisplay ?? 'days', hoursPerDay: settings.data?.hoursPerDay ?? 7.5 };
  if (!bundle.data || milestones === null) {
    return (
      <Dialog open title="Add…" testId="dialog-quickadd-reading" onClose={onClose}>
        {bundle.isError
          ? <p><span role="alert" className="field-error">{project.title} could not be read.</span>{' '}<Button size="sm" testId="shell-add-reread" onClick={() => void bundle.refetch()}>Try again</Button></p>
          : <p role="status" className="muted">Reading {project.title}…</p>}
        <div className="dialog-actions"><Button testId="shell-add-reading-cancel" onClick={onClose}>Cancel</Button></div>
      </Dialog>
    );
  }
  const { id, type } = bundle.data.project;
  if (kind === 'task') {
    return <TaskDialogs state={{ kind: 'add' }} projectId={id} rows={bundle.data.tasks} milestones={bundle.data.milestones} units={units} dates={dates} onClose={onClose} quick={{ extra: inProject(project, quick.extra), added: (task) => quick.added(projectRowHref(project.key, 'task', task)) }} />;
  }
  return (
    <MilestoneDialogs
      state={{ kind: 'add', as: 'milestone', count: count ?? milestones.length }} projectId={id} milestones={milestones} rows={bundle.data.milestones} event={type === 'event'} dates={dates} onClose={onClose}
      quick={{ extra: inProject(project, quick.extra), added: (milestone) => quick.added(projectRowHref(project.key, 'milestone', milestone)) }}
    />
  );
}

export function QuickAdd({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>({ at: 'choose' });
  const [another, setAnother] = useState(false);
  const [round, setRound] = useState(0); // the next one of "Add another" is a new, empty form
  const saved = useRef(false);
  const again = useRef(false);
  // OWN-D150 (d): after a save with "Add another" the toast of the record just added (Undo, Open) is drawn inside the form that has opened again, so it can be used
  const [reopened, setReopened] = useState(false);
  const toasts = useToasts();
  const location = useLocation();
  const close = () => { setStep({ at: 'choose' }); setAnother(false); setReopened(false); again.current = false; saved.current = false; onClose(); };
  /** A form has closed: after a save with "Add another" the same form opens again, empty; otherwise quick add is over. */
  const formClosed = () => {
    if (saved.current && again.current) { saved.current = false; setReopened(true); setRound((n) => n + 1); return; }
    close();
  };
  const added = (href: string): OpenLink => { saved.current = true; return { href, go: () => void navigate(href) }; };
  const { above } = toasts;
  const inForm = useCallback((label: HTMLElement | null) => above(reopened && label ? label.closest('dialog') : null), [above, reopened]);
  // Open in that toast leaves for the record: the empty form goes. A form with text in it is asked about by the guard first, and is dropped only by its answer.
  const place = `${location.pathname}${location.search}${location.hash}`;
  const stood = useRef(place);
  useEffect(() => {
    if (stood.current === place) return;
    stood.current = place;
    if (open && reopened) close();
  });
  const extra = (
    <label className="shell-add-another" ref={inForm}>
      <input type="checkbox" data-testid="shell-add-another" checked={another} onChange={(event) => { again.current = event.target.checked; setAnother(event.target.checked); }} />
      <span>Add another</span>
    </label>
  );
  if (!open) return null;
  return (
    <>
      <Dialog open={step.at !== 'form'} title="Add…" testId="dialog-quickadd" onClose={close}>
        {step.at === 'choose' ? (
          <>
            <div className="shell-add-kinds" role="group" aria-label="What to add">
              {ADD_KINDS.map(({ kind, label }) => (
                <Button key={kind} testId={`shell-add-kind-${kind}`} onClick={() => setStep(kind === 'project' ? { at: 'form', kind } : { at: 'project', kind })}>{label}</Button>
              ))}
            </div>
            <div className="dialog-actions"><Button testId="shell-add-cancel" onClick={close}>Cancel</Button></div>
          </>
        ) : null}
        {step.at === 'project' ? <ProjectPicker kind={step.kind} onBack={() => setStep({ at: 'choose' })} onPick={(project) => setStep({ at: 'form', kind: step.kind, project })} /> : null}
      </Dialog>
      {step.at === 'form' && step.kind === 'project' ? <NewProjectForm key={round} onClose={formClosed} quick={{ extra, added: (key) => added(`/projects/${key}`) }} /> : null}
      {step.at === 'form' && step.kind !== 'project' ? <ItemForm key={round} kind={step.kind} project={step.project} quick={{ extra, added }} onClose={formClosed} /> : null}
      <ShellUnsavedGuard />
    </>
  );
}
