// R1-SHELL D4: replaces the `/dependencies` placeholder without editing the shell.
import type { RouteDef } from '../../shell/routes.tsx';
import { lazyPage } from '../../shell/lazyPage.tsx';

const DependenciesPage = lazyPage('dependencies', () => import('./Dependencies.tsx').then((page) => page.DependenciesPage));
const route: RouteDef = { path: '/dependencies', element: <DependenciesPage /> };
export default route;
