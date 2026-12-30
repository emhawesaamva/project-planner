// OWN-D111 (UI-100 Entry, REL-120): Settings, one path per section, so `/settings/users` and `/settings/tokens` stay not found. `/settings/system` is OWN-D158.
import { Navigate } from 'react-router';
import type { RouteDef } from '../../shell/routes.tsx';
import { lazyPage } from '../../shell/lazyPage.tsx';

const SettingsPage = lazyPage('settings', () => import('./Settings.tsx').then((page) => page.SettingsPage));
const routes: RouteDef[] = [
  { path: '/settings', element: <Navigate to="/settings/general" replace /> },
  { path: '/settings/general', element: <SettingsPage section="general" /> },
  { path: '/settings/goals', element: <SettingsPage section="goals" /> },
  { path: '/settings/groups', element: <SettingsPage section="groups" /> },
  { path: '/settings/events', element: <SettingsPage section="events" /> },
  { path: '/settings/projects', element: <SettingsPage section="projects" /> },
  { path: '/settings/trash', element: <SettingsPage section="trash" /> },
  { path: '/settings/system', element: <SettingsPage section="system" /> },
];
export default routes;
