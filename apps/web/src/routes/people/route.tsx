// R1-SHELL D4: replaces the `/people` placeholder without editing the shell.
import type { RouteDef } from '../../shell/routes.tsx';
import { lazyPage } from '../../shell/lazyPage.tsx';

const LoadPage = lazyPage('people', () => import('./Load.tsx').then((page) => page.LoadPage));
const route: RouteDef = { path: '/people', element: <LoadPage /> };
export default route;
