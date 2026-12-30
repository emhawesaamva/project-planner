// R1-SHELL D4: replaces the `/quarters` placeholder without editing the shell.
import type { RouteDef } from '../../shell/routes.tsx';
import { lazyPage } from '../../shell/lazyPage.tsx';

const QuartersPage = lazyPage('quarters', () => import('./Quarters.tsx').then((page) => page.QuartersPage));
const route: RouteDef = { path: '/quarters', element: <QuartersPage /> };
export default route;
