// R1-SHELL D4: replaces the `/dependencies` placeholder without editing the shell.
import type { RouteDef } from '../../shell/routes.tsx';
import { DependenciesPage } from './Dependencies.tsx';

const route: RouteDef = { path: '/dependencies', element: <DependenciesPage /> };
export default route;
