// REL-054 (6): the shell owns the route table and builds it by convention from one route file per route folder
// (`routes/<name>/route.tsx`, default export `{ path, element }`). R1-SHELL ships a placeholder for every rail route of
// UI-100; a screen lane adds its route file in its own folder and replaces the placeholder without editing the shell.
import type { ReactElement } from 'react';
import { useParams } from 'react-router';
import { EmptyState, PageTitle } from '../components/index.ts';

export interface RouteDef { path: string; element: ReactElement }

function PlaceholderPage({ title, area, testId }: { title: string; area: string; testId: string }) {
  return (
    <section data-testid={testId}>
      <PageTitle>{title}</PageTitle>
      <EmptyState area={area} title={`${title} is not available yet.`}>This screen arrives in a later step of Release 1.</EmptyState>
    </section>
  );
}

function ProjectPlaceholder() {
  const { key = '' } = useParams();
  return <PlaceholderPage title={`Project ${key}`} area="project" testId="project-section-placeholder" />;
}

const PLACEHOLDERS: RouteDef[] = [
  { path: '/goals', element: <PlaceholderPage title="Goals" area="goals" testId="goals-section-placeholder" /> },
  { path: '/roadmap', element: <PlaceholderPage title="Roadmap" area="roadmap" testId="roadmap-section-placeholder" /> },
  { path: '/quarters', element: <PlaceholderPage title="Quarters" area="quarters" testId="quarters-section-placeholder" /> },
  { path: '/workload', element: <PlaceholderPage title="Workload" area="load" testId="load-section-placeholder" /> }, // owner 2026-12-30: titled Workload (OWN-D56: People)
  { path: '/team', element: <PlaceholderPage title="Team" area="team" testId="team-section-placeholder" /> }, // OWN-D54
  { path: '/dependencies', element: <PlaceholderPage title="Dependencies" area="deps" testId="deps-section-placeholder" /> },
  { path: '/projects', element: <PlaceholderPage title="Projects" area="projects" testId="projects-section-placeholder" /> },
  { path: '/projects/:key', element: <ProjectPlaceholder /> },
];

/** OWN-D111: a route file may serve several paths (Settings has one per section). */
const modules = import.meta.glob<{ default: RouteDef | RouteDef[] }>('../routes/*/route.tsx', { eager: true });

export function buildRoutes(contributed: RouteDef[] = Object.values(modules).flatMap((m) => m.default)): RouteDef[] {
  const byPath = new Map<string, RouteDef>(PLACEHOLDERS.map((route) => [route.path, route]));
  for (const route of contributed) byPath.set(route.path, route);
  return [...byPath.values()];
}

export const ROUTES = buildRoutes();
