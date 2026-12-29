// R1-PAGE: the drawer host. The project page hosts one right-side drawer at a time, chosen by the `drawer` URL parameter
// (`?drawer=<name>`); R1-SIZE registers the read-only Scope and End date drawer (UI-365) under the name `size` in `PROJECT_DRAWERS`
// and adds the "Scope and End date…" button that calls `openDrawer('size')`. Release 1's page builds neither: with no drawer
// registered the parameter is ignored and nothing renders (R1PG-D5).
import type { ComponentType } from 'react';
import { useSearchParams } from 'react-router';
import type { ProjectBundle } from './queries.ts';
import type { UnitContext } from './project.ts';
import { withDrawer } from './project.ts';
import { FinishByDrawer } from './FinishByDrawer.tsx';
import { SizeDrawer } from './SizeDrawer.tsx';

/** What every drawer receives: the project's page data and the closing function (the shared `Drawer` shows Close and handles Esc). */
export interface ProjectDrawerProps { projectKey: string; bundle: ProjectBundle; units: UnitContext; onClose: () => void }

/** name -> drawer. R1-PAGE left it empty; R1-SIZE registers `size` (UI-365), R3-ASSIST `finishby` (UI-364). */
export const PROJECT_DRAWERS: Record<string, ComponentType<ProjectDrawerProps>> = { size: SizeDrawer, finishby: FinishByDrawer };

/** The open drawer's name and the functions that open and close it. Every write starts from `window.location.search` (R1P6A-D8). */
export function useProjectDrawer(): { name: string | null; openDrawer: (name: string) => void; closeDrawer: () => void } {
  const [params, setParams] = useSearchParams();
  const requested = params.get('drawer');
  return {
    name: requested !== null && Object.hasOwn(PROJECT_DRAWERS, requested) ? requested : null,
    // UC-43: opening replaces the history entry, as closing does: the drawer is a view of this page, so one Back leaves the page
    openDrawer: (name) => setParams(withDrawer(window.location.search, name), { replace: true }),
    closeDrawer: () => setParams(withDrawer(window.location.search, null), { replace: true }),
  };
}

/** Renders the open drawer, if one is registered under the requested name. */
export function ProjectDrawerHost(props: Omit<ProjectDrawerProps, 'onClose'>) {
  const { name, closeDrawer } = useProjectDrawer();
  const Drawer = name === null ? undefined : PROJECT_DRAWERS[name];
  return Drawer ? <Drawer {...props} onClose={closeDrawer} /> : null;
}
