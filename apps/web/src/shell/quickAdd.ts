// R3-NAV (OWN-D147, UI-135): quick add, the parts without a screen: which projects a milestone or a task can be added to, how the list is narrowed
// by what is typed, and which project is chosen when the dialog opens.
import { PLAN_LIFECYCLES } from '../routes/project/project.ts';

export type AddKind = 'project' | 'milestone' | 'task';
export const ADD_KINDS: readonly { kind: AddKind; label: string }[] = [{ kind: 'project', label: 'Project' }, { kind: 'milestone', label: 'Milestone' }, { kind: 'task', label: 'Task' }];

export interface AddProject { id: string; key: string; title: string; type: string; lifecycle: string }

/** Open projects (proposed, active, paused), by title. A task goes on a work project only: an event has no tasks. */
export function offered(projects: readonly AddProject[], kind: Exclude<AddKind, 'project'>): AddProject[] {
  return projects.filter((project) => PLAN_LIFECYCLES.includes(project.lifecycle) && (kind !== 'task' || project.type === 'work')).sort((a, b) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }));
}

const fold = (text: string): string => text.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase();

/** The projects whose title or key holds every word typed, whatever the case and the accents. Nothing typed: all of them. */
export function narrowed(projects: readonly AddProject[], typed: string): AddProject[] {
  const words = fold(typed).split(/\s+/).filter((word) => word !== '');
  return projects.filter((project) => { const text = fold(`${project.title} ${project.key}`); return words.every((word) => text.includes(word)); });
}

/** The key of the project whose page is open, from the address; null on any other page. */
export function openProjectKey(pathname: string): string | null {
  const match = /^\/projects\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  try { return decodeURIComponent(match[1] as string); } catch { return null; }
}

/** The project the picker starts on: the one whose page is open, when it is one of those on offer. */
export const prefilled = (projects: readonly AddProject[], pathname: string): AddProject | null => projects.find((project) => project.key === openProjectKey(pathname)) ?? null;

/** The project Continue takes: the chosen one while it is in the narrowed list, else the first of the list (the one a list box shows as chosen). */
export function picked(shown: readonly AddProject[], chosenId: string | null): AddProject | null {
  return shown.find((project) => project.id === chosenId) ?? shown[0] ?? null;
}

export const kindWord = (kind: Exclude<AddKind, 'project'>): string => (kind === 'milestone' ? 'milestone' : 'task');
/** Said in place of the list when there is nothing to choose. */
export const noneText = (kind: Exclude<AddKind, 'project'>, any: boolean): string => (any ? 'No project matches. Type less, or clear the box.' : kind === 'task' ? 'There is no open work project to add a task to. Add a project first.' : 'There is no open project to add a milestone to. Add a project first.');
