// R1-PROJECTS: replaces the `/projects` placeholder without editing the shell (R1-SHELL D4). `/projects/:key` stays the shell's
// placeholder until R1-PAGE.
import type { RouteDef } from '../../shell/routes.tsx';
import { ProjectsPage } from './Projects.tsx';

const route: RouteDef = { path: '/projects', element: <ProjectsPage /> };
export default route;
