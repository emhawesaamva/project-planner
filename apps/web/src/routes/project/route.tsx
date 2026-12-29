// R1-PAGE: replaces the shell's `/projects/:key` placeholder without editing the shell (R1-SHELL D4; lane `screen-project-page`).
import type { RouteDef } from '../../shell/routes.tsx';
import { ProjectPage } from './Project.tsx';

const route: RouteDef = { path: '/projects/:key', element: <ProjectPage /> };
export default route;
