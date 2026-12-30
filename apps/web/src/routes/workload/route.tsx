// The Workload page (owner 2026-12-30; before that People, OWN-D56).
import type { RouteDef } from '../../shell/routes.tsx';
import { lazyPage } from '../../shell/lazyPage.tsx';

const LoadPage = lazyPage('workload', () => import('./Load.tsx').then((page) => page.LoadPage));
const route: RouteDef = { path: '/workload', element: <LoadPage /> };
export default route;
