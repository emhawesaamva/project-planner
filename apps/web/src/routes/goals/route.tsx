// R1-SHELL D4: replaces the `/goals` placeholder without editing the shell.
import type { RouteDef } from '../../shell/routes.tsx';
import { lazyPage } from '../../shell/lazyPage.tsx';

const GoalsPage = lazyPage('goals', () => import('./Goals.tsx').then((page) => page.GoalsPage));
const route: RouteDef = { path: '/goals', element: <GoalsPage /> };
export default route;
